// Builds README.md from tools/README.template.md, injecting schemas, real examples from
// scripts/data/*.json and the query code from scripts/consultas.js (keeps the report in sync
// with the scripts). Usage (repo root): node tools/build-readme.js
const fs = require('fs');
const root = path => require('path').join(__dirname, '..', path);
const read = (p) => fs.readFileSync(root(p), 'utf8');

// --- schemas (extracted from 03-create-collections.js with a mocked db) ---
const schemas = {};
global.db = { getSiblingDB: () => ({ getCollectionNames: () => [], createCollection: (n, o) => { schemas[n] = o.validator.$jsonSchema; }, getCollection: () => ({ drop() {} }) }) };
global.print = () => {};
eval(read('scripts/03-create-collections.js').replace(/^const mdb/m, 'var mdb'));
const tname = (s) => s.enum ? s.enum.join(' \\| ') : [].concat(s.bsonType).join(' \\| ');

const patterns = {
  stores: ['Resolver el comercio por `slug` (catálogo público): `find({ slug })`.', 'Raíz de todos los datos; documento pequeño y estable.'],
  users: ['Listar los usuarios activos de un comercio: `find({ storeId, active: true })`.', 'Baja lógica con `active`.'],
  categories: ['Listar las categorías activas ordenadas: `find({ storeId, active: true }).sort({ sortOrder: 1 })`.', ''],
  products: ['Productos activos y publicados de una categoría para el catálogo: índice `(storeId, active, published, categoryId, name)`.', 'Variantes por referencia; `searchName` (minúsculas, sin tildes) para búsqueda de texto.'],
  variants: ['Buscar una variante por código de barras o SKU en el POS: índices únicos `(storeId, barcode)` y `(storeId, sku)`.', 'Colección plana (talle × color) porque su stock cambia en cada venta. Disponible = `physicalStock − reservedStock`.'],
  stockMovements: ['Ver los movimientos de una variante ordenados por fecha: índice `(storeId, variantId, date)`.', 'Solo se crea (append-only). Guarda el stock resultante tras cada movimiento.'],
  sales: ['Historial de ventas por estado y período: `(storeId, status, date)`; reporte por medio de pago con `$unwind` de `payments`.', 'Ítems y pagos embebidos; precios copiados (snapshot); no se eliminan, se anulan.'],
  orders: ['Seguir pedidos por estado/fecha y detectar los vencidos: `(status, expiresAt)`.', 'Pedido online con reserva de stock; `statusHistory` embebido.'],
  orderCodes: ['Consultar un pedido por su código sin conocer el comercio: `findOne({ _id: code })`.', 'Código aleatorio, difícil de adivinar.'],
  cashRegisters: ['Ver la caja abierta de un comercio y los cierres del día: `(storeId, status, openedAt)`.', 'El resumen por medio de pago se calcula al cerrar.'],
  counters: ['Obtener el próximo número de venta con `findOneAndUpdate` + `$inc` (atómico).', '`_id` es el `storeId`.'],
  changeLog: ['Mostrar la auditoría de un comercio filtrando por entidad, usuario o documento afectado: índices `(storeId, entity, date)`, `(storeId, userId, date)`, `(storeId, affected, date)`.', 'Solo se crea; `seq` correlativo por comercio.'],
};

let cols = '';
for (const name of Object.keys(schemas)) {
  const docs = JSON.parse(read(`scripts/data/${name}.json`));
  const sc = schemas[name];
  // prefer a document that shows the structure variations
  let ex = docs[0];
  if (name === 'orders') ex = docs.find((d) => d.deliveryMethod === 'SHIPPING' && d.status === 'DELIVERED') || ex;
  if (name === 'sales') ex = docs.find((d) => d.status === 'VOIDED') || ex;
  cols += `#### \`${name}\` (${docs.length} documentos)\n\n`;
  cols += `| Campo | Tipo | Obligatorio |\n|---|---|---|\n`;
  for (const [k, v] of Object.entries(sc.properties)) cols += `| \`${k}\` | ${tname(v)} | ${(sc.required || []).includes(k) || k === '_id' ? 'sí' : 'no'} |\n`;
  cols += `\n**Patrón de acceso:** ${patterns[name][0]}  \n`;
  if (patterns[name][1]) cols += `**Modelado:** ${patterns[name][1]}\n`;
  cols += `\nEjemplo:\n\n\`\`\`json\n${JSON.stringify(ex, null, 2)}\n\`\`\`\n\n`;
}

// --- queries (from consultas.js) ---
const src = read('scripts/consultas.js');
const dash = /^\/\/ -{20,}$/;
const lines = src.split('\n');
const blocks = [];
for (let i = 0; i < lines.length; i++) {
  if (dash.test(lines[i]) && /^\/\/ (READ|WRITE) \d/.test(lines[i + 1] || '')) {
    const title = lines[i + 1].replace(/^\/\/ /, '');
    let j = i + 2; const biz = [];
    while (!dash.test(lines[j])) { biz.push(lines[j].replace(/^\/\/ ?/, '')); j++; }
    let k = j + 1; const code = [];
    while (k < lines.length && !(dash.test(lines[k]) && /^\/\/ (READ|WRITE) \d/.test(lines[k + 1] || ''))) { code.push(lines[k]); k++; }
    blocks.push({ title, biz: biz.join(' ').replace(/\s+/g, ' ').trim(), code: code.join('\n').trim() });
  }
}
const es = [
  ['Filtro por coincidencia exacta', 'En el POS el cajero escanea un código de barras; el sistema debe encontrar al instante la variante (talle y color) para sumarla a la venta.'],
  ['Operadores de comparación sobre números y fechas', '¿Qué ventas registradas de la primera semana de noviembre superaron los $50.000 y se pagaron con tarjeta o transferencia? (los importes están en centavos).'],
  ['Propiedades anidadas con notación de punto', '¿Qué pedidos pendientes hay que enviar a la ciudad de Mendoza? El equipo de preparación agrupa los envíos por zona. `shippingAddress` existe solo en los pedidos con envío.'],
  ['Proyección que excluye `_id`', 'Lista de reposición para el proveedor: variantes con 5 o menos unidades físicas, solo con los campos que el proveedor necesita.'],
  ['Elementos de una lista con `$elemMatch`', '¿Qué ventas incluyeron 2 o más unidades de una remera en una misma línea? Las dos condiciones deben cumplirse sobre el mismo elemento del arreglo; por eso hace falta `$elemMatch`.'],
  ['`$set` que modifica un campo existente y agrega una propiedad nueva', 'Marketing reescribe la descripción de un producto (campo existente) y lo etiqueta con una temporada (propiedad nueva y opcional).'],
  ['`$inc` atómico sobre un contador', 'Cada vez que un cliente abre un producto del catálogo público, su contador de visitas sube en uno. `$inc` es atómico: las visitas simultáneas no pierden cuentas.'],
  ['Eliminación segura con filtro estricto', 'Limpiar una categoría inactiva y sin productos. Antes de borrar se verifica con `countDocuments` que el filtro coincide con un solo documento y que no tiene productos. (Las ventas y los movimientos de stock nunca se borran.)'],
];
const names = ['q1-exacta', 'q2-comparacion', 'q3-anidadas', 'q4-proyeccion', 'q5-elemmatch', 'w1-set', 'w2-inc', 'w3-delete'];
let q = '';
blocks.forEach((b, i) => {
  q += `### ${i < 5 ? 'Lectura ' + (i + 1) : 'Escritura ' + (i - 4)}: ${es[i][0]}\n\n\`\`\`js\n${b.code}\n\`\`\`\n\n**Problema de negocio:** ${es[i][1]}\n\n`;
  q += `**Captura:** ![${names[i]}](docs/img/consulta-${names[i]}.png)  \n`;
  if (i === 1) q += `![q2-comparacion (continuación)](docs/img/consulta-q2-comparacion-2.png)  \n`;
  q += `*Qué muestra y qué demuestra: la ejecución de la consulta en \`mongosh\` con el usuario \`appEstore\` y su resultado.${i === 1 ? ' La salida es larga y se muestra en dos capturas consecutivas.' : ''}*\n\n`;
});
if (blocks.length !== 8) { console.error('expected 8 query blocks, got ' + blocks.length); process.exit(1); }

const out = read('tools/README.template.md').replace('{{COLLECTIONS}}', cols.trim()).replace('{{QUERIES}}', q.trim());
fs.writeFileSync(root('README.md'), out);
console.log('README.md written,', out.length, 'chars,', blocks.length, 'queries');
