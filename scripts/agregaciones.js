// Extra demo (not required by the exam): aggregation pipelines of the business reports.
//   mongosh "<app connection string>" --file scripts/agregaciones.js
const mdb = db.getSiblingDB('mi_e_store');
const storeId = mdb.stores.findOne({ slug: 'indumentaria-aurora' })._id;
const hr = (t) => print('\n=== ' + t + ' ===');

hr('A1 Sales by day and payment method (cents)');
printjson(mdb.sales.aggregate([
  { $match: { storeId, status: 'REGISTERED' } },
  { $unwind: '$payments' },
  { $group: {
      _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$date', timezone: 'America/Argentina/Buenos_Aires' } }, method: '$payments.method' },
      amount: { $sum: '$payments.amount' }, payments: { $sum: 1 } } },
  { $sort: { '_id.day': 1, '_id.method': 1 } },
]).toArray());

hr('A2 Top 5 best-selling variants');
printjson(mdb.sales.aggregate([
  { $match: { storeId, status: 'REGISTERED' } },
  { $unwind: '$items' },
  { $group: { _id: '$items.variantId', productName: { $first: '$items.productName' }, size: { $first: '$items.size' }, color: { $first: '$items.color' },
      units: { $sum: '$items.quantity' }, revenue: { $sum: '$items.subtotal' } } },
  { $sort: { units: -1, revenue: -1 } },
  { $limit: 5 },
]).toArray());

hr('A3 Active products of a category with their variants ($lookup)');
const cat = mdb.categories.findOne({ storeId, name: 'Remeras' });
printjson(mdb.products.aggregate([
  { $match: { storeId, active: true, categoryId: cat._id } },
  { $lookup: { from: 'variants', localField: '_id', foreignField: 'productId', as: 'variants' } },
  { $project: { _id: 0, name: 1, 'variants.size': 1, 'variants.color': 1, 'variants.price': 1,
      available: { $sum: { $map: { input: '$variants', as: 'v', in: { $subtract: ['$$v.physicalStock', '$$v.reservedStock'] } } } } } },
]).toArray());

hr('A4 Expired orders still holding stock (PENDING and expiresAt <= now, all stores)');
printjson(mdb.orders.find({ status: 'PENDING', expiresAt: { $lte: new Date() } },
  { _id: 0, code: 1, storeId: 1, expiresAt: 1, total: 1 }).toArray());
