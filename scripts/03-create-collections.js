// Creates all collections with $jsonSchema validation (run as admin).
//   mongosh "mongodb://adminEstore:<ADMIN_PASSWORD>@localhost:27017,localhost:27018,localhost:27019/?replicaSet=rsEstore&authSource=admin" --file scripts/03-create-collections.js
// Note: money is stored as integer cents; bsonType "number" accepts int/long/double
// and "minimum: 0" enforces the rule "stock and amounts are never negative".
const mdb = db.getSiblingDB('mi_e_store');

const oid = { bsonType: 'objectId' };
const str = { bsonType: 'string', minLength: 1 };
const money = { bsonType: 'number', minimum: 0 };
const qty = { bsonType: 'number', minimum: 1 };
const date = { bsonType: 'date' };
const bool = { bsonType: 'bool' };

const saleLine = {
  bsonType: 'object',
  required: ['variantId', 'productName', 'size', 'color', 'quantity', 'unitPrice', 'subtotal'],
  properties: { variantId: oid, productName: str, size: str, color: str, quantity: qty, unitPrice: money, subtotal: money },
};

const schemas = {
  stores: {
    required: ['name', 'slug', 'contact', 'catalogActive', 'reservationExpiryHours', 'status', 'createdAt'],
    properties: {
      name: str, slug: str,
      contact: { bsonType: 'object', properties: { phone: str, email: str, address: str } },
      catalogActive: bool,
      reservationExpiryHours: { bsonType: 'number', minimum: 1, maximum: 168 },
      status: { enum: ['ACTIVE', 'SUSPENDED'] }, createdAt: date,
    },
  },
  users: {
    required: ['storeId', 'name', 'email', 'role', 'permissions', 'active', 'createdAt'],
    properties: { storeId: oid, name: str, email: str, role: { enum: ['ADMIN', 'EMPLOYEE'] }, permissions: { bsonType: 'array', items: str }, active: bool, createdAt: date },
  },
  categories: {
    required: ['storeId', 'name', 'sortOrder', 'active'],
    properties: { storeId: oid, name: str, sortOrder: { bsonType: 'number' }, active: bool },
  },
  products: {
    required: ['storeId', 'name', 'searchName', 'categoryId', 'images', 'active', 'published', 'createdAt', 'updatedAt'],
    properties: {
      storeId: oid, name: str, searchName: str, description: { bsonType: 'string' }, material: { bsonType: 'string' },
      categoryId: oid, images: { bsonType: 'array', items: str }, active: bool, published: bool,
      catalogViews: { bsonType: 'number', minimum: 0 }, createdAt: date, updatedAt: date,
    },
  },
  variants: {
    required: ['storeId', 'productId', 'productName', 'size', 'color', 'sku', 'barcode', 'price', 'physicalStock', 'reservedStock', 'active'],
    properties: {
      storeId: oid, productId: oid, productName: str, size: str, color: str, sku: str, barcode: str,
      price: money, physicalStock: money, reservedStock: money, active: bool,
    },
  },
  stockMovements: {
    required: ['storeId', 'variantId', 'type', 'quantity', 'physicalStockAfter', 'reservedStockAfter', 'reason', 'refType', 'userId', 'date'],
    properties: {
      storeId: oid, variantId: oid,
      type: { enum: ['INITIAL_LOAD', 'SALE', 'SALE_VOID', 'RESERVATION', 'RESERVATION_RELEASE', 'ADJUSTMENT'] },
      quantity: { bsonType: 'number' }, physicalStockAfter: money, reservedStockAfter: money,
      reason: str, refType: { enum: ['INITIAL', 'SALE', 'ORDER', 'ADJUSTMENT'] },
      refId: { bsonType: ['objectId', 'null'] }, userId: oid, date,
    },
  },
  sales: {
    required: ['storeId', 'number', 'date', 'userId', 'cashRegisterId', 'items', 'payments', 'discount', 'total', 'status'],
    properties: {
      storeId: oid, number: { bsonType: 'number', minimum: 1 }, date, userId: oid, cashRegisterId: oid, orderId: oid,
      items: { bsonType: 'array', minItems: 1, items: saleLine },
      payments: {
        bsonType: 'array', minItems: 1, maxItems: 4, // up to 4 payments (sum = total is checked by the application/transaction)
        items: { bsonType: 'object', required: ['method', 'amount'], properties: { method: { enum: ['CASH', 'TRANSFER', 'CARD', 'OTHER'] }, amount: money } },
      },
      discount: money, total: money, status: { enum: ['REGISTERED', 'VOIDED'] },
      voidReason: str, voidedBy: oid, voidedAt: date,
    },
  },
  orders: {
    required: ['storeId', 'code', 'date', 'status', 'expiresAt', 'deliveryMethod', 'customer', 'items', 'total', 'statusHistory'],
    properties: {
      storeId: oid, code: str, date, expiresAt: date,
      status: { enum: ['PENDING', 'DELIVERED', 'CANCELLED', 'EXPIRED'] },
      deliveryMethod: { enum: ['PICKUP', 'SHIPPING'] },
      customer: { bsonType: 'object', required: ['name', 'contact'], properties: { name: str, contact: { bsonType: 'object', properties: { phone: str, email: str } } } },
      shippingAddress: { bsonType: 'object', required: ['street', 'city'], properties: { street: str, city: str } },
      items: { bsonType: 'array', minItems: 1, items: saleLine }, total: money, saleId: oid,
      statusHistory: { bsonType: 'array', items: { bsonType: 'object', required: ['status', 'date'], properties: { status: str, date, userId: { bsonType: ['objectId', 'null'] } } } },
    },
  },
  orderCodes: { required: ['storeId', 'orderId'], properties: { _id: str, storeId: oid, orderId: oid } },
  cashRegisters: {
    required: ['storeId', 'openedBy', 'openedAt', 'openingAmount', 'status'],
    properties: {
      storeId: oid, openedBy: oid, openedAt: date, closedAt: date, openingAmount: money,
      status: { enum: ['OPEN', 'CLOSED'] },
      summary: { bsonType: 'object', properties: { CASH: money, TRANSFER: money, CARD: money, OTHER: money } },
    },
  },
  counters: { required: ['sales', 'changes'], properties: { _id: oid, sales: { bsonType: 'number', minimum: 0 }, changes: { bsonType: 'number', minimum: 0 } } },
  changeLog: {
    required: ['storeId', 'seq', 'userId', 'source', 'date', 'entity', 'affected', 'action'],
    properties: {
      storeId: oid, seq: { bsonType: 'number', minimum: 1 }, userId: oid, source: { enum: ['ONLINE', 'OFFLINE'] }, date,
      entity: str, affected: { bsonType: 'array', items: str }, action: str,
    },
  },
};

for (const [name, schema] of Object.entries(schemas)) {
  if (mdb.getCollectionNames().includes(name)) { mdb.getCollection(name).drop(); }
  mdb.createCollection(name, {
    validator: { $jsonSchema: { bsonType: 'object', ...schema } },
    validationLevel: 'strict',
    validationAction: 'error',
  });
  print('created collection: ' + name);
}
