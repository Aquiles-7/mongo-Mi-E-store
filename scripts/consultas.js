// The 8 MQL queries of the exam (5 reads + 3 writes), run as the APPLICATION user.
//   mongosh "mongodb://appEstore:<APP_PASSWORD>@localhost:27017,localhost:27018,localhost:27019/mi_e_store?replicaSet=rsEstore&authSource=mi_e_store" --file scripts/consultas.js
// Every query is scoped by storeId (multi-tenant): each store only sees its own data.
const mdb = db.getSiblingDB('mi_e_store');
const store = mdb.stores.findOne({ slug: 'indumentaria-aurora' });
const storeId = store._id;
const hr = (t) => print('\n=== ' + t + ' ===');

// ---------------------------------------------------------------------------
// READ 1 - Exact match.
// Business problem: at the POS the cashier scans a barcode; the system must find
// the variant (size/color) instantly to add it to the sale.
// ---------------------------------------------------------------------------
hr('Q1 exact match: variant by barcode');
const sample = mdb.variants.findOne({ storeId, active: true });
printjson(mdb.variants.find({ storeId, barcode: sample.barcode }).toArray());

// ---------------------------------------------------------------------------
// READ 2 - Comparison operators on numbers and dates ($gte, $lt, $gt, $in).
// Business problem: "Which registered sales of the first week of November were
// above $50.000 and paid by card or transfer?" (amounts are in cents).
// ---------------------------------------------------------------------------
hr('Q2 comparison operators: big sales of the period');
printjson(mdb.sales.find({
  storeId,
  status: 'REGISTERED',
  date: { $gte: ISODate('2026-11-03T00:00:00-03:00'), $lt: ISODate('2026-11-10T00:00:00-03:00') },
  total: { $gt: 5000000 },
  'payments.method': { $in: ['CARD', 'TRANSFER'] },
}, { number: 1, date: 1, total: 1, 'payments.method': 1, _id: 0 }).sort({ date: 1 }).toArray());

// ---------------------------------------------------------------------------
// READ 3 - Nested properties with dot notation.
// Business problem: "Which pending orders must be shipped to Mendoza city?"
// The preparation team groups the deliveries by zone. shippingAddress exists only
// in SHIPPING orders (structural variation by business rule).
// ---------------------------------------------------------------------------
hr('Q3 dot notation: pending shipping orders in Mendoza');
printjson(mdb.orders.find({
  storeId,
  status: 'PENDING',
  deliveryMethod: 'SHIPPING',
  'shippingAddress.city': 'Mendoza',
}).toArray());

// ---------------------------------------------------------------------------
// READ 4 - Projection that explicitly excludes _id.
// Business problem: restock list sent to the supplier: variants with 5 or fewer
// units physically in stock, only the fields the supplier needs.
// ---------------------------------------------------------------------------
hr('Q4 projection without _id: low-stock variants');
printjson(mdb.variants.find(
  { storeId, active: true, physicalStock: { $lte: 5 } },
  { _id: 0, sku: 1, productName: 1, size: 1, color: 1, physicalStock: 1, reservedStock: 1 }
).sort({ physicalStock: 1 }).toArray());

// ---------------------------------------------------------------------------
// READ 5 - List elements with $elemMatch.
// Business problem: "Which sales included 2 or more units of the SAME t-shirt line
// item?" Both conditions must hold on the same array element, which is why
// $elemMatch is needed instead of two separate dot-notation conditions.
// ---------------------------------------------------------------------------
hr('Q5 $elemMatch: sales with 2+ units of a t-shirt in one line');
printjson(mdb.sales.find(
  { storeId, items: { $elemMatch: { productName: /^Remera/, quantity: { $gte: 2 } } } },
  { _id: 0, number: 1, date: 1, 'items.productName': 1, 'items.quantity': 1 }
).toArray());

// ---------------------------------------------------------------------------
// WRITE 1 - $set: modifies an existing field and adds a NEW property.
// Business problem: marketing rewrites the description of a product (existing
// field) and tags it with a season (new optional property).
// ---------------------------------------------------------------------------
hr('W1 $set: update description and add "season"');
printjson(mdb.products.updateOne(
  { storeId, name: 'Campera de abrigo' },
  { $set: { description: 'Campera acolchada con capucha desmontable.', season: 'INVIERNO-2027', updatedAt: new Date() } }
));
printjson(mdb.products.findOne({ storeId, name: 'Campera de abrigo' }, { _id: 0, name: 1, description: 1, season: 1, updatedAt: 1 }));

// ---------------------------------------------------------------------------
// WRITE 2 - Atomic $inc on a numeric counter.
// Business problem: each time a customer opens a product in the public catalog,
// its visit counter goes up by one. $inc is atomic: concurrent visits never lose counts.
// ---------------------------------------------------------------------------
hr('W2 $inc: catalog visit counter');
const prod = { storeId, name: 'Jean recto clásico' };
print('before: ' + mdb.products.findOne(prod).catalogViews);
printjson(mdb.products.updateOne(prod, { $inc: { catalogViews: 1 } }));
print('after:  ' + mdb.products.findOne(prod).catalogViews);

// ---------------------------------------------------------------------------
// WRITE 3 - Safe delete with strict filter, verified first.
// Business problem: clean up an old inactive category that has no products.
// (Sales and stock movements are never deleted: business rule. Categories can be.)
// ---------------------------------------------------------------------------
hr('W3 safe deleteOne');
const oldCat = mdb.categories.findOne({ storeId, name: 'Temporada vieja (prueba)', active: false });
if (!oldCat) {
  print('Category already deleted (the script is idempotent).');
} else {
  const filter = { _id: oldCat._id, storeId, active: false };
  print('matching categories: ' + mdb.categories.countDocuments(filter));                 // must be 1
  print('products in that category: ' + mdb.products.countDocuments({ storeId, categoryId: oldCat._id })); // must be 0
  if (mdb.categories.countDocuments(filter) === 1 && mdb.products.countDocuments({ storeId, categoryId: oldCat._id }) === 0) {
    printjson(mdb.categories.deleteOne(filter));
  }
}
