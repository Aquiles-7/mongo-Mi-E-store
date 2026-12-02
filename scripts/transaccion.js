// ACID multi-document transaction: REGISTER A SALE (exam section 8).
// Steps inside ONE transaction: for each item decrease physicalStock (only if enough
// available units), create the stockMovements, increment the store counters, insert the sale
// and append the changeLog entry. If any step fails, EVERYTHING is rolled back.
// Run as the APPLICATION user, with the 3 nodes up (w:"majority" needs the secondary):
//   mongosh "mongodb://appEstore:<APP_PASSWORD>@localhost:27017,localhost:27018,localhost:27019/mi_e_store?replicaSet=rsEstore&authSource=mi_e_store" --file scripts/transaccion.js
const DB_NAME = 'mi_e_store';
const mdb = db.getSiblingDB(DB_NAME);          // used ONLY to read the "before/after" state
const store = mdb.stores.findOne({ slug: 'indumentaria-aurora' });
const storeId = store._id;
const staff = mdb.users.findOne({ storeId, role: 'EMPLOYEE', active: true });
const register = mdb.cashRegisters.findOne({ storeId, status: 'OPEN' });

// Two sample variants (active, with stock)
const [vA, vB] = mdb.variants.find({ storeId, active: true, physicalStock: { $gte: 5 } }).sort({ sku: 1 }).limit(2).toArray();

function snapshot(label) {
  const a = mdb.variants.findOne({ _id: vA._id }), b = mdb.variants.findOne({ _id: vB._id });
  print(`  [${label}] ${a.sku} physical=${a.physicalStock} | ${b.sku} physical=${b.physicalStock} | ` +
    `sales=${mdb.sales.countDocuments({ storeId })} | movements=${mdb.stockMovements.countDocuments({ storeId })} | ` +
    `counter=${JSON.stringify(mdb.counters.findOne({ _id: storeId }, { _id: 0 }))}`);
}

// lines: [{ variant, quantity }]. Throws if a business rule is violated.
function registerSale(lines) {
  const session = db.getMongo().startSession();
  // IMPORTANT: every operation goes through the SESSION database (sdb), not through "db",
  // otherwise it would be outside the transaction and would not be rolled back.
  const sdb = session.getDatabase(DB_NAME);
  session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
  try {
    const now = new Date();
    const items = [];
    const movementDocs = [];
    for (const { variant, quantity } of lines) {
      // Atomic guard: decrease only if available (physical - reserved) >= quantity.
      // If not, nothing matches => business rule "stock never negative" is violated.
      const r = sdb.variants.updateOne(
        { _id: variant._id, storeId, active: true, $expr: { $gte: [{ $subtract: ['$physicalStock', '$reservedStock'] }, quantity] } },
        { $inc: { physicalStock: -quantity } }
      );
      if (r.matchedCount === 0) { throw new Error(`Insufficient available stock for ${variant.sku} (requested ${quantity})`); }
      const after = sdb.variants.findOne({ _id: variant._id });  // reads its own write inside the transaction
      items.push({ variantId: variant._id, productName: variant.productName, size: variant.size, color: variant.color,
        quantity, unitPrice: variant.price, subtotal: variant.price * quantity });
      movementDocs.push({ storeId, variantId: variant._id, type: 'SALE', quantity: -quantity,
        physicalStockAfter: after.physicalStock, reservedStockAfter: after.reservedStock,
        reason: 'Venta (transaction demo)', refType: 'SALE', refId: null, userId: staff._id, date: now });
    }
    const total = items.reduce((acc, i) => acc + i.subtotal, 0);
    // Correlative number: atomic $inc on the store counter, inside the transaction.
    const counter = sdb.counters.findOneAndUpdate({ _id: storeId }, { $inc: { sales: 1, changes: 1 } }, { returnDocument: 'after' });
    const saleId = new ObjectId();
    sdb.sales.insertOne({ _id: saleId, storeId, number: counter.sales, date: now, userId: staff._id, cashRegisterId: register._id,
      items, payments: [{ method: 'CASH', amount: total }], discount: 0, total, status: 'REGISTERED' });
    movementDocs.forEach((m) => { m.refId = saleId; });
    sdb.stockMovements.insertMany(movementDocs);
    sdb.changeLog.insertOne({ storeId, seq: counter.changes, userId: staff._id, source: 'ONLINE', date: now,
      entity: 'sales', affected: [saleId.toString()], action: 'SALE_REGISTERED', after: { number: counter.sales, total } });
    session.commitTransaction();
    return counter.sales;
  } catch (e) {
    session.abortTransaction();   // rollback: the database stays exactly as it was
    throw e;
  } finally {
    session.endSession();
  }
}

print('\n=== SCENARIO 1: SUCCESS (2 items, enough stock) ===');
snapshot('before');
const number = registerSale([{ variant: vA, quantity: 1 }, { variant: vB, quantity: 2 }]);
print(`  commitTransaction OK -> sale #${number}`);
snapshot('after ');

print('\n=== SCENARIO 2: FORCED FAILURE (2nd item asks for more units than available) ===');
snapshot('before');
try {
  // The 1st item would succeed (stock is decreased inside the transaction) and the 2nd one
  // violates the "stock never negative" rule => abortTransaction() undoes the 1st decrease too.
  registerSale([{ variant: vA, quantity: 1 }, { variant: vB, quantity: 100000 }]);
} catch (e) {
  print('  abortTransaction -> ' + e.message);
}
snapshot('after ');
print('\nCompare both "before/after" lines of scenario 2: they must be identical.');
