// Creates the indexes (all multi-tenant indexes start with storeId). Run as admin.
const mdb = db.getSiblingDB('mi_e_store');

mdb.stores.createIndex({ slug: 1 }, { unique: true });
mdb.users.createIndex({ storeId: 1, email: 1 }, { unique: true });
mdb.categories.createIndex({ storeId: 1, sortOrder: 1 });

// POS lookup by SKU / barcode, unique per store
mdb.variants.createIndex({ storeId: 1, sku: 1 }, { unique: true });
mdb.variants.createIndex({ storeId: 1, barcode: 1 }, { unique: true });
mdb.variants.createIndex({ storeId: 1, productId: 1 });
// low-stock report
mdb.variants.createIndex({ storeId: 1, active: 1, physicalStock: 1 });

// public catalog: active + published products of a category
mdb.products.createIndex({ storeId: 1, active: 1, published: 1, categoryId: 1, name: 1 });
mdb.products.createIndex({ searchName: 'text' });

mdb.sales.createIndex({ storeId: 1, number: 1 }, { unique: true });
mdb.sales.createIndex({ storeId: 1, status: 1, date: 1 });
mdb.sales.createIndex({ storeId: 1, userId: 1, date: 1 });

mdb.orders.createIndex({ storeId: 1, status: 1, date: 1 });
mdb.orders.createIndex({ status: 1, expiresAt: 1 }); // expire orders of all stores
mdb.orders.createIndex({ code: 1 }, { unique: true });

mdb.stockMovements.createIndex({ storeId: 1, variantId: 1, date: 1 });

mdb.cashRegisters.createIndex({ storeId: 1, status: 1, openedAt: 1 });

mdb.changeLog.createIndex({ storeId: 1, seq: 1 }, { unique: true });
mdb.changeLog.createIndex({ storeId: 1, entity: 1, date: 1 });
mdb.changeLog.createIndex({ storeId: 1, userId: 1, date: 1 });
mdb.changeLog.createIndex({ storeId: 1, affected: 1, date: 1 });

print('indexes created');
['variants', 'sales', 'orders', 'changeLog'].forEach((c) => print(c + ': ' + mdb[c].getIndexes().length + ' indexes'));
