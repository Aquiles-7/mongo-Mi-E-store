// Loads scripts/data/*.json (MongoDB Extended JSON) into mi_e_store. Run as admin.
// Run from the repository root so the relative path works:
//   mongosh "<admin connection string>" --file scripts/05-seed.js
// Collections are emptied first, so the script can be run again safely.
const fs = require('fs');
const path = require('path');
const dir = path.join('scripts', 'data');
const mdb = db.getSiblingDB('mi_e_store');
const order = ['stores', 'users', 'categories', 'products', 'variants', 'cashRegisters', 'sales', 'orders', 'orderCodes', 'stockMovements', 'counters', 'changeLog'];

for (const name of order) {
  const docs = EJSON.parse(fs.readFileSync(path.join(dir, name + '.json'), 'utf8'));
  mdb.getCollection(name).deleteMany({});
  const res = mdb.getCollection(name).insertMany(docs);
  print(name.padEnd(16) + Object.keys(res.insertedIds).length + ' documents');
}
