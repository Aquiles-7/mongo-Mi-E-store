// Deterministic seed generator for the "mi_e_store" database.
// Usage (from repo root): node tools/generate-seed.js
// It simulates a timeline of sales / orders / adjustments so that stock,
// movements, counters and the change log are consistent with the business rules.
// The output is written as MongoDB Extended JSON (one file per collection)
// into scripts/data/. Committed output means the instructor does NOT need to run this.

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'scripts', 'data');
fs.mkdirSync(OUT, { recursive: true });

// ---------- helpers ----------
let rngState = 20261121;
function rnd() { // mulberry32
  rngState |= 0; rngState = (rngState + 0x6d2b79f5) | 0;
  let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];

const counters = {};
function oid(kind) { // deterministic 24-hex ObjectId
  counters[kind] = (counters[kind] || 0) + 1;
  const k = Buffer.from(kind).toString('hex').padEnd(8, '0').slice(0, 8);
  return k + String(counters[kind]).padStart(16, '0');
}
const O = (hex) => ({ $oid: hex });
// Argentina is UTC-3: "local" strings are converted to UTC.
function D(local) { // 'YYYY-MM-DD HH:MM' local -> Date
  const [d, t] = local.split(' ');
  return new Date(`${d}T${t}:00.000-03:00`);
}
const J = (date) => ({ $date: date.toISOString() });
function addHours(date, h) { return new Date(date.getTime() + h * 3600 * 1000); }
const strip = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- stores ----------
const stores = [
  { hex: oid('store'), name: 'Indumentaria Aurora', slug: 'indumentaria-aurora',
    contact: { phone: '+54 261 555-0101', email: 'hola@aurora.demo.test', address: 'Calle Ficticia 123, Mendoza' },
    catalogActive: true, reservationExpiryHours: 48, status: 'ACTIVE', createdAt: D('2026-09-15 10:00') },
  { hex: oid('store'), name: 'Norte Urbano', slug: 'norte-urbano',
    contact: { phone: '+54 261 555-0202', email: 'contacto@norteurbano.demo.test', address: 'Avenida Inventada 456, Godoy Cruz' },
    catalogActive: true, reservationExpiryHours: 24, status: 'ACTIVE', createdAt: D('2026-09-20 11:00') },
];

// ---------- users ----------
const userNames = [
  ['Lucía Ferrer', 'ADMIN'], ['Martín Soto', 'EMPLOYEE'], ['Camila Ibarra', 'EMPLOYEE'],
  ['Tomás Reyes', 'EMPLOYEE'], ['Paula Giménez', 'EMPLOYEE'],
];
const users = [];
const usersByStore = {};
stores.forEach((st, si) => {
  usersByStore[st.hex] = [];
  userNames.forEach(([name, role], i) => {
    const nm = si === 0 ? name : name.replace(/^(\S+)/, (m) => ({ Lucía: 'Julieta', Martín: 'Nicolás', Camila: 'Valentina', Tomás: 'Bruno', Paula: 'Rocío' }[m] || m));
    const u = {
      _id: O(oid('user')), storeId: O(st.hex), name: nm,
      email: `${strip(nm).replace(/[^a-z]+/g, '.')}@demo.test`,
      role, permissions: role === 'ADMIN' ? ['SALES', 'STOCK', 'PRODUCTS', 'REPORTS', 'USERS', 'VOID_SALE'] : (i === 1 ? ['SALES', 'STOCK', 'PRODUCTS'] : ['SALES']),
      active: !(si === 0 && i === 4), // one inactive user (soft delete)
      createdAt: D('2026-09-16 09:00'),
    };
    users.push(u); usersByStore[st.hex].push(u);
  });
});

// ---------- categories ----------
const catNames = ['Remeras', 'Pantalones', 'Camperas', 'Accesorios'];
const categories = [];
const catsByStore = {};
stores.forEach((st) => {
  catsByStore[st.hex] = {};
  catNames.forEach((n, i) => {
    const c = { _id: O(oid('cat')), storeId: O(st.hex), name: n, sortOrder: i + 1, active: true };
    categories.push(c); catsByStore[st.hex][n] = c;
  });
});
// Empty inactive category used by the "safe delete" query (query 8).
categories.push({ _id: O(oid('cat')), storeId: O(stores[0].hex), name: 'Temporada vieja (prueba)', sortOrder: 99, active: false });

// ---------- products & variants ----------
const catalog = [
  // [name, category, basePrice(pesos), sizes, colors, optional description?, optional material?]
  ['Remera básica algodón', 'Remeras', 14990, ['S', 'M', 'L'], ['Blanco', 'Negro'], 'Remera de algodón peinado, corte regular.', 'Algodón'],
  ['Remera oversize estampada', 'Remeras', 18990, ['M', 'L'], ['Negro', 'Arena'], 'Remera oversize con estampa frontal.', 'Algodón'],
  ['Remera deportiva dry-fit', 'Remeras', 21990, ['S', 'M', 'L'], ['Azul'], null, 'Poliéster'],
  ['Jean recto clásico', 'Pantalones', 42990, ['38', '40', '42'], ['Azul'], 'Jean de denim rígido, tiro medio.', 'Denim'],
  ['Jogger cargo', 'Pantalones', 38990, ['S', 'M', 'L'], ['Verde', 'Negro'], 'Jogger con bolsillos laterales.', null],
  ['Short de baño', 'Pantalones', 19990, ['M', 'L'], ['Celeste', 'Coral'], null, null],
  ['Campera de abrigo', 'Camperas', 79990, ['M', 'L', 'XL'], ['Negro', 'Gris'], 'Campera acolchada con capucha.', 'Poliéster'],
  ['Rompevientos liviano', 'Camperas', 54990, ['S', 'M'], ['Rojo'], 'Rompevientos impermeable plegable.', null],
  ['Gorra visera curva', 'Accesorios', 9990, ['ÚNICO'], ['Negro', 'Beige'], null, null],
  ['Cinturón de cuero', 'Accesorios', 15990, ['90', '100'], ['Marrón'], 'Cinturón de cuero vacuno con hebilla metálica.', 'Cuero'],
];

const products = [];
const variants = [];
const variantsByStore = {};
const colorCode = { Blanco: 'BLA', Negro: 'NEG', Arena: 'ARE', Azul: 'AZU', Verde: 'VER', Celeste: 'CEL', Coral: 'COR', Gris: 'GRI', Rojo: 'ROJ', Beige: 'BEI', 'Marrón': 'MAR' };
let barcodeSeq = 779000000000;
stores.forEach((st, si) => {
  variantsByStore[st.hex] = [];
  catalog.forEach(([name, cat, price, sizes, colors, desc, material], pi) => {
    const prodHex = oid('prod');
    const created = D('2026-09-25 12:00');
    const p = {
      _id: O(prodHex), storeId: O(st.hex), name: si === 1 ? name.replace('Remera', 'Remera urbana') : name,
      categoryId: catsByStore[st.hex][cat]._id,
      images: pi % 3 === 2 ? [] : [`products/${st.slug}/${pi + 1}-a.webp`, `products/${st.slug}/${pi + 1}-b.webp`].slice(0, pi % 3 === 1 ? 1 : 2),
      active: !(si === 0 && pi === 9), // one product with soft delete
      published: !(si === 1 && pi === 5),
      catalogViews: ri(0, 120),
      createdAt: created, updatedAt: created,
    };
    p.searchName = strip(p.name);
    if (desc) p.description = desc;       // optional field
    if (material) p.material = material;  // optional field (structure variation)
    products.push(p);
    sizes.forEach((size) => colors.forEach((color) => {
      barcodeSeq += 1;
      const vprice = Math.round(price * (si === 1 ? 1.08 : 1) / 10) * 10;
      const v = {
        _id: O(oid('var')), storeId: O(st.hex), productId: p._id, productName: p.name,
        size, color,
        sku: `${si === 0 ? 'AUR' : 'NUR'}-${String(pi + 1).padStart(2, '0')}-${colorCode[color]}-${size.replace('Ú', 'U')}`,
        barcode: String(barcodeSeq),
        price: vprice * 100, // cents
        physicalStock: 0, reservedStock: 0, active: p.active,
      };
      variants.push(v); variantsByStore[st.hex].push(v);
    }));
  });
});

// ---------- simulation state ----------
const stockMovements = [];
const sales = [];
const orders = [];
const orderCodes = [];
const cashRegisters = [];
const changeLog = [];
const cnt = {}; // per store {sales, changes}
stores.forEach((st) => { cnt[st.hex] = { sales: 0, changes: 0 }; });

const vById = new Map(variants.map((v) => [v._id.$oid, v]));
const pById = new Map(products.map((p) => [p._id.$oid, p]));

function move(st, v, type, quantity, reason, refType, refId, user, date) {
  // 'quantity' is signed over the field it moves; physical/reserved are updated by the caller first.
  stockMovements.push({
    _id: O(oid('mov')), storeId: O(st.hex), variantId: v._id, type, quantity,
    physicalStockAfter: v.physicalStock, reservedStockAfter: v.reservedStock,
    reason, refType, refId: refId ? O(refId) : null, userId: user._id, date: J(date),
  });
}
function log(st, user, date, entity, affected, action, before, after) {
  cnt[st.hex].changes += 1;
  const e = {
    _id: O(oid('chg')), storeId: O(st.hex), seq: cnt[st.hex].changes, userId: user._id, source: 'ONLINE',
    date: J(date), entity, affected: affected.map((a) => a), action,
  };
  if (before !== undefined) e.before = before;
  if (after !== undefined) e.after = after;
  changeLog.push(e);
}
const avail = (v) => v.physicalStock - v.reservedStock;

// Initial load (admin) on 2026-10-01
stores.forEach((st) => {
  const admin = usersByStore[st.hex][0];
  variantsByStore[st.hex].forEach((v, i) => {
    if (!v.active) { v.physicalStock = 0; return; }
    v.physicalStock = i % 7 === 0 ? ri(3, 6) : ri(8, 30); // some low-stock variants
    move(st, v, 'INITIAL_LOAD', v.physicalStock, 'Carga inicial de inventario', 'INITIAL', null, admin, D('2026-10-01 09:00'));
    log(st, admin, D('2026-10-01 09:00'), 'variants', [v._id.$oid], 'STOCK_INITIAL_LOAD', undefined, { physicalStock: v.physicalStock });
  });
});

function chooseLines(st, maxLines) {
  const pool = variantsByStore[st.hex].filter((v) => v.active && avail(v) > 0);
  const n = ri(1, maxLines);
  const chosen = [];
  for (let i = 0; i < n; i++) {
    const v = pick(pool);
    if (chosen.find((c) => c.v === v)) continue;
    const q = Math.min(avail(v), rnd() < 0.3 ? 2 : 1);
    chosen.push({ v, q });
  }
  return chosen;
}
const lineOf = ({ v, q }) => ({
  variantId: v._id, productName: v.productName, size: v.size, color: v.color,
  quantity: q, unitPrice: v.price, subtotal: v.price * q,
});

function openRegister(st, user, date) {
  const day = date.toISOString().slice(0, 10) + '|' + st.hex;
  let reg = cashRegisters.find((r) => r._day === day);
  if (!reg) {
    reg = { _day: day, _id: O(oid('cash')), storeId: O(st.hex), openedBy: user._id, openedAt: J(addHours(date, -1)), openingAmount: 2000000, status: 'OPEN', _sales: [] };
    cashRegisters.push(reg);
  }
  return reg;
}

function makeSale(st, user, date, lines, orderHex) {
  const reg = openRegister(st, user, date);
  cnt[st.hex].sales += 1;
  const items = lines.map(lineOf);
  const gross = items.reduce((a, i) => a + i.subtotal, 0);
  const discount = rnd() < 0.2 ? Math.round(gross * 0.1 / 100) * 100 : 0;
  const total = gross - discount;
  const methods = ['CASH', 'TRANSFER', 'CARD', 'CARD', 'OTHER'];
  let payments;
  if (rnd() < 0.3 && total > 100000) {
    const first = Math.round(total * 0.4 / 100) * 100;
    payments = [{ method: pick(['CASH', 'TRANSFER']), amount: first }, { method: 'CARD', amount: total - first }];
  } else payments = [{ method: pick(methods), amount: total }];
  const sale = {
    _id: O(oid('sale')), storeId: O(st.hex), number: cnt[st.hex].sales, date: J(date), userId: user._id,
    cashRegisterId: reg._id, items, payments, discount, total, status: 'REGISTERED',
  };
  if (orderHex) sale.orderId = O(orderHex); // optional field: only sales that come from an online order
  sales.push(sale); reg._sales.push(sale);
  return sale;
}

function doSale(st, user, date, orderLines, orderHex) {
  const lines = orderLines || chooseLines(st, 3);
  lines.forEach(({ v, q }) => { v.physicalStock -= q; });
  const sale = makeSale(st, user, date, lines, orderHex);
  lines.forEach(({ v, q }) => move(st, v, 'SALE', -q, `Venta #${sale.number}`, 'SALE', sale._id.$oid, user, date));
  log(st, user, date, 'sales', [sale._id.$oid], 'SALE_REGISTERED', undefined, { number: sale.number, total: sale.total });
  return sale;
}

const orderState = {}; // key -> {order, lines}
const saleByIndex = {}; // per store ordinal -> sale
let custSeq = 0;
const custNames = ['Ana Pérez Demo', 'Luis Gómez Demo', 'Carla Rossi Demo', 'Diego Sosa Demo', 'Marta Lima Demo', 'Hugo Paz Demo'];
const streets = ['Calle Falsa 100', 'Pasaje Imaginario 45', 'Av. Ejemplo 900'];

function doOrder(st, key, user, date) {
  const lines = chooseLines(st, 2);
  lines.forEach(({ v, q }) => { v.reservedStock += q; });
  const orderHex = oid('order');
  custSeq += 1;
  const shipping = custSeq % 2 === 0;
  const total = lines.reduce((a, l) => a + l.v.price * l.q, 0);
  const o = {
    _id: O(orderHex), storeId: O(st.hex),
    code: `PED-${(0x1a2b3c4d + custSeq * 7919).toString(36).toUpperCase()}${(custSeq * 31337 % 9973).toString(36).toUpperCase()}`,
    date: J(date), status: 'PENDING', expiresAt: J(addHours(date, st.reservationExpiryHours)),
    deliveryMethod: shipping ? 'SHIPPING' : 'PICKUP',
    customer: { name: custNames[custSeq % custNames.length], contact: { phone: `+54 261 555-0${300 + custSeq}`, email: `cliente${custSeq}@demo.test` } },
    items: lines.map(lineOf), total,
    statusHistory: [{ status: 'PENDING', date: J(date), userId: null }],
  };
  if (shipping) o.shippingAddress = { street: pick(streets), city: custSeq % 4 === 0 ? 'Godoy Cruz' : 'Mendoza' };
  lines.forEach(({ v, q }) => move(st, v, 'RESERVATION', q, `Reserva pedido ${o.code}`, 'ORDER', orderHex, user, date));
  orders.push(o); orderCodes.push({ _id: o.code, storeId: O(st.hex), orderId: o._id });
  orderState[key] = { order: o, lines, st };
  log(st, user, date, 'orders', [orderHex], 'ORDER_CREATED', undefined, { code: o.code, total });
}
function closeOrder(key, newStatus, user, date) {
  const { order, lines, st } = orderState[key];
  const delivered = newStatus === 'DELIVERED';
  const label = delivered ? 'Entrega' : (newStatus === 'EXPIRED' ? 'Vencimiento' : 'Cancelación');
  // 1) release the reservation (always)
  lines.forEach(({ v, q }) => {
    v.reservedStock -= q;
    move(st, v, 'RESERVATION_RELEASE', -q, `${label} pedido ${order.code}`, 'ORDER', order._id.$oid, user, date);
  });
  // 2) on delivery, the reservation becomes a sale (physical stock goes down)
  if (delivered) {
    lines.forEach(({ v, q }) => { v.physicalStock -= q; });
    const sale = makeSale(st, user, date, lines, order._id.$oid);
    lines.forEach(({ v, q }) => move(st, v, 'SALE', -q, `Entrega pedido ${order.code} (venta #${sale.number})`, 'SALE', sale._id.$oid, user, date));
    order.saleId = sale._id;
    log(st, user, date, 'sales', [sale._id.$oid], 'SALE_REGISTERED', undefined, { number: sale.number, total: sale.total, orderId: order._id.$oid });
  }
  order.status = newStatus;
  order.statusHistory.push({ status: newStatus, date: J(date), userId: newStatus === 'EXPIRED' ? null : user._id });
  log(st, user, date, 'orders', [order._id.$oid], 'ORDER_' + newStatus, { status: 'PENDING' }, { status: newStatus });
}
function doVoid(st, user, date, number, reason) {
  const sale = sales.find((s) => s.storeId.$oid === st.hex && s.number === number);
  sale.items.forEach((it) => {
    const v = vById.get(it.variantId.$oid);
    v.physicalStock += it.quantity;
    move(st, v, 'SALE_VOID', it.quantity, `Anulación venta #${number}`, 'SALE', sale._id.$oid, user, date);
  });
  sale.status = 'VOIDED'; sale.voidReason = reason; sale.voidedBy = user._id; sale.voidedAt = J(date);
  log(st, user, date, 'sales', [sale._id.$oid], 'SALE_VOIDED', { status: 'REGISTERED' }, { status: 'VOIDED', voidReason: reason });
}
function doAdjust(st, user, date, delta, reason) {
  const v = pick(variantsByStore[st.hex].filter((x) => x.active && x.physicalStock + delta >= 0 && avail(x) + delta >= 0));
  const before = v.physicalStock;
  v.physicalStock += delta;
  move(st, v, 'ADJUSTMENT', delta, reason, 'ADJUSTMENT', null, user, date);
  log(st, user, date, 'variants', [v._id.$oid], 'STOCK_ADJUSTMENT', { physicalStock: before }, { physicalStock: v.physicalStock });
}

// ---------- timeline (local times) ----------
// action: S=sale, O=order, D=deliver, C=cancel, X=expire, V=void(number), A=adjust(delta)
const timeline = [
  [0, '2026-11-03 10:15', 'S'], [0, '2026-11-03 11:40', 'S'], [0, '2026-11-03 17:05', 'S'],
  [0, '2026-11-04 09:30', 'O', 'oA1'], [0, '2026-11-04 12:10', 'S'], [0, '2026-11-05 10:00', 'D', 'oA1'],
  [0, '2026-11-05 15:20', 'S'], [0, '2026-11-06 11:00', 'O', 'oA2'], [0, '2026-11-06 16:45', 'S'],
  [0, '2026-11-07 10:30', 'S'], [0, '2026-11-07 12:00', 'V', 2, 'Error de talle, el cliente devolvió la prenda'],
  [0, '2026-11-08 11:05', 'X', 'oA2'], [0, '2026-11-10 10:00', 'O', 'oA3'], [0, '2026-11-10 12:30', 'S'],
  [0, '2026-11-11 17:00', 'C', 'oA3'], [0, '2026-11-12 09:00', 'A', -2, 'Corrección por conteo físico'],
  [0, '2026-11-12 11:20', 'S'], [0, '2026-11-13 14:10', 'S'], [0, '2026-11-14 10:45', 'O', 'oA4'],
  [0, '2026-11-14 16:00', 'D', 'oA4'], [0, '2026-11-17 10:00', 'O', 'oA5'], [0, '2026-11-19 11:30', 'S'],
  [0, '2026-11-20 10:15', 'O', 'oA6'], [0, '2026-11-20 15:00', 'S'],
  [1, '2026-11-05 10:00', 'S'], [1, '2026-11-05 13:00', 'S'], [1, '2026-11-06 11:00', 'O', 'oB1'],
  [1, '2026-11-06 17:00', 'D', 'oB1'], [1, '2026-11-09 12:00', 'S'], [1, '2026-11-12 10:00', 'O', 'oB2'],
  [1, '2026-11-13 12:00', 'C', 'oB2'], [1, '2026-11-16 11:00', 'S'], [1, '2026-11-18 09:30', 'O', 'oB3'],
  [1, '2026-11-18 15:00', 'S'], [1, '2026-11-19 09:00', 'D', 'oB3'], [1, '2026-11-19 10:00', 'O', 'oB4'],
  [1, '2026-11-20 12:00', 'A', 8, 'Reposición por proveedor (ajuste)'], [1, '2026-11-21 09:00', 'O', 'oB5'],
];
timeline.sort((a, b) => D(a[1]) - D(b[1]));
// Make sure a sale of 2+ units of a "Remera" exists for the $elemMatch query: forced in the first store.
let forcedElem = false;
timeline.forEach(([si, when, act, a, b]) => {
  const st = stores[si];
  const staff = usersByStore[st.hex].filter((u) => u.active);
  const user = act === 'V' ? staff[0] : pick(staff.slice(1));
  const date = D(when);
  if (act === 'S') {
    if (si === 0 && !forcedElem) {
      const v = variantsByStore[st.hex].find((x) => x.productName.startsWith('Remera básica') && avail(x) >= 2);
      doSale(st, user, date, [{ v, q: 2 }]); forcedElem = true;
    } else doSale(st, user, date);
  } else if (act === 'O') doOrder(st, a, user, date);
  else if (act === 'D') closeOrder(a, 'DELIVERED', user, date);
  else if (act === 'C') closeOrder(a, 'CANCELLED', user, date);
  else if (act === 'X') closeOrder(a, 'EXPIRED', user, date);
  else if (act === 'V') doVoid(st, user, date, a, b);
  else if (act === 'A') doAdjust(st, staff[0], date, a, b);
});

// ---------- close cash registers (all but the last one per store) ----------
stores.forEach((st) => {
  const regs = cashRegisters.filter((r) => r.storeId.$oid === st.hex).sort((x, y) => x._day.localeCompare(y._day));
  regs.forEach((r, i) => {
    const closeIt = i < regs.length - 1;
    if (closeIt) {
      const summary = { CASH: 0, TRANSFER: 0, CARD: 0, OTHER: 0 };
      r._sales.filter((s) => s.status === 'REGISTERED').forEach((s) => s.payments.forEach((p) => { summary[p.method] += p.amount; }));
      r.status = 'CLOSED'; r.summary = summary;
      r.closedAt = J(addHours(new Date(r.openedAt.$date), 9));
    }
  });
});
cashRegisters.forEach((r) => { delete r._day; delete r._sales; });

// ---------- counters ----------
const countersDocs = stores.map((st) => ({ _id: O(st.hex), sales: cnt[st.hex].sales, changes: cnt[st.hex].changes }));

// ---------- finalize stores/users dates ----------
const storesOut = stores.map(({ hex, ...rest }) => ({ _id: O(hex), ...rest, createdAt: J(rest.createdAt) }));
users.forEach((u) => { u.createdAt = J(u.createdAt); });
products.forEach((p) => { p.createdAt = J(p.createdAt); p.updatedAt = J(p.updatedAt); });
cashRegisters.forEach((r) => { /* dates already converted */ });

// ---------- consistency checks ----------
function assert(c, m) { if (!c) { console.error('CHECK FAILED: ' + m); process.exit(1); } }
variants.forEach((v) => {
  assert(v.physicalStock >= 0 && v.reservedStock >= 0, 'negative stock ' + v.sku);
  assert(v.reservedStock <= v.physicalStock, 'reserved > physical ' + v.sku);
});
// movement replay equals final stock
const replay = new Map();
stockMovements.forEach((m) => {
  const k = m.variantId.$oid; const s = replay.get(k) || { p: 0, r: 0 };
  if (m.type === 'RESERVATION' || m.type === 'RESERVATION_RELEASE') s.r += m.quantity; else s.p += m.quantity;
  replay.set(k, s);
  assert(m.physicalStockAfter === s.p && m.reservedStockAfter === s.r, 'movement snapshot mismatch');
});
variants.forEach((v) => { const s = replay.get(v._id.$oid) || { p: 0, r: 0 }; assert(s.p === v.physicalStock && s.r === v.reservedStock, 'replay mismatch ' + v.sku); });
sales.forEach((s) => {
  assert(s.payments.reduce((a, p) => a + p.amount, 0) === s.total, 'payments != total #' + s.number);
  assert(s.items.reduce((a, i) => a + i.subtotal, 0) - s.discount === s.total, 'total mismatch');
});
// query-coverage checks (so the demo queries return data)
assert(sales.some((s) => s.items.some((i) => i.productName.startsWith('Remera') && i.quantity >= 2)), 'no elemMatch sale');
assert(orders.some((o) => o.status === 'PENDING' && new Date(o.expiresAt.$date) < new Date('2026-11-21T20:00:00Z')), 'no stale pending order');
assert(orders.some((o) => o.status === 'PENDING' && o.deliveryMethod === 'SHIPPING' && o.shippingAddress.city === 'Mendoza'), 'no pending shipping order in Mendoza');
assert(variants.some((v) => v.active && v.physicalStock <= 5), 'no low stock');
assert(sales.some((s) => s.status === 'VOIDED'), 'no voided sale');

// ---------- write ----------
const files = { stores: storesOut, users, categories, products, variants, stockMovements, sales, orders, orderCodes, cashRegisters, counters: countersDocs, changeLog };
for (const [name, docs] of Object.entries(files)) {
  fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(docs, null, 2) + '\n');
}
console.log('seed generated:', Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.length])));
