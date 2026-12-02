# Mi E-Store — base de datos MongoDB para un SaaS de punto de venta e inventario

Examen final de **Bases de Datos III** · Proyecto Integrador NoSQL · Estudiante: Aquiles Ferreyra Arca

> Convenciones: informe en español; colecciones, campos, scripts y comentarios de código en inglés. Los importes se guardan como enteros en **centavos**. Todos los datos de ejemplo son inventados (comercios ficticios, correos `@demo.test`).

## Índice

1. [Presentación](#1-presentación)
2. [Modelo de datos](#2-modelo-de-datos)
3. [Cambios en el modelo](#3-cambios-en-el-modelo)
4. [Arquitectura](#4-arquitectura)
5. [Puesta en marcha](#5-puesta-en-marcha)
6. [Consultas MQL](#6-consultas-mql)
7. [Bitácora del failover](#7-bitácora-del-failover)
8. [Transacción ACID](#8-transacción-acid)
9. [Reporte de seguridad](#9-reporte-de-seguridad)
10. [Conclusiones](#10-conclusiones)

---

## 1. Presentación

**Mi E-Store** es un SaaS multi-comercio para comercios de indumentaria. Reúne tres funciones: un **punto de venta (POS)** para registrar ventas en el mostrador, un **catálogo público** con pedidos online que reservan stock, y el **control de inventario** (stock físico y reservado, con historial de movimientos). Cada comercio ve solamente sus propios datos.

**Rol de la base de datos:** guarda el catálogo (productos y variantes talle × color), el stock, las ventas, los pedidos online, las cajas y una bitácora de auditoría. La base de datos se llama `mi_e_store`.

**Por qué un modelo orientado a documentos:**

- Una venta o un pedido es una unidad que se lee y se escribe completa: sus ítems y sus pagos nacen y mueren con ella, así que se guardan *dentro* del mismo documento (una sola lectura, sin joins).
- Los productos de indumentaria tienen atributos opcionales (material, descripción, imágenes). En documentos, esos campos simplemente existen o no, sin columnas vacías.
- El historial de ventas debe ser inmutable: copiar nombre y precio dentro de la venta (snapshot) es natural en documentos.
- Las operaciones críticas (vender, reservar) tocan pocos documentos y necesitan consistencia: se resuelven con transacciones multi-documento sobre un replica set.

## 2. Modelo de datos

Hay **12 colecciones planas**. Todas llevan `storeId` (multi-comercio) salvo `stores`; los índices multi-comercio empiezan por `storeId`. Colecciones principales (≥ 10 documentos): `products`, `variants`, `sales`, `orders`, `stockMovements`, `users`, `changeLog`.

### Criterio general: anidar o referenciar

| Decisión | Qué | Justificación (patrón de acceso) |
|---|---|---|
| **Anidar** | `items` y `payments` dentro de `sales` | La pantalla de venta/ticket y el reporte por medio de pago siempre leen ítems y pagos junto con la venta; son pocos (máx. 4 pagos) y no se consultan solos. |
| **Anidar** | `items`, `customer`, `statusHistory`, `shippingAddress` dentro de `orders` | Seguir un pedido por su código muestra todo junto; el cliente no tiene cuenta, así que no hay entidad propia. |
| **Anidar** | `contact` dentro de `stores`, `summary` dentro de `cashRegisters` | Se muestran siempre con su dueño y son pequeños. |
| **Referenciar** | `variants.productId` → `products` | Un producto tiene muchas variantes con stock que cambia en cada venta; anidarlas haría crecer y reescribir el producto en cada operación. |
| **Referenciar** | `products.categoryId` → `categories`, `sales.userId` → `users`, `sales.cashRegisterId` → `cashRegisters` | Entidades con vida propia que se editan por separado. |
| **Copiar (snapshot)** | `productName`, `size`, `color`, `unitPrice` dentro de cada ítem de venta/pedido; `productName` dentro de `variants` | Cambiar el precio o el nombre de un producto no debe alterar el historial de ventas ni exigir `$lookup` para el POS. |
| **Colección propia, append-only** | `stockMovements`, `changeLog` | Crecen sin límite (no caben en un documento de 16 MB) y solo se agregan. |
| **Baja lógica** | campo `active` | Preserva el historial y las referencias. |

### Variaciones de estructura justificadas por el negocio

1. **`products`**: `description` y `material` son opcionales (hay productos sin ellos); `images` puede ser una lista vacía o de 1 o 2 elementos.
2. **`orders`**: `shippingAddress` existe **solo** si `deliveryMethod = "SHIPPING"`; `saleId` aparece solo cuando el pedido fue entregado.
3. **`sales`**: `orderId` solo existe si la venta proviene de un pedido online; `voidReason`, `voidedBy` y `voidedAt` solo existen en ventas anuladas; `payments` tiene 1 o 2 elementos.

### Colecciones, patrones de acceso y ejemplos

{{COLLECTIONS}}

### Relaciones lógicas

```mermaid
erDiagram
    stores ||--o{ users : "storeId"
    stores ||--o{ categories : "storeId"
    stores ||--o{ products : "storeId"
    stores ||--o{ sales : "storeId"
    stores ||--o{ orders : "storeId"
    stores ||--o{ cashRegisters : "storeId"
    stores ||--|| counters : "_id = storeId"
    categories ||--o{ products : "categoryId"
    products ||--o{ variants : "productId"
    variants ||--o{ stockMovements : "variantId"
    users ||--o{ sales : "userId"
    cashRegisters ||--o{ sales : "cashRegisterId"
    orders |o--o| sales : "saleId / orderId"
    orders ||--|| orderCodes : "orderId"
    sales ||--o{ SALE_ITEM : "embedded items"
    sales ||--o{ PAYMENT : "embedded payments"
    orders ||--o{ ORDER_ITEM : "embedded items"
    users ||--o{ changeLog : "userId"
```

### Reglas de negocio reflejadas en los datos

- El stock nunca es negativo (validador `$jsonSchema` con `minimum: 0` + condición atómica en la transacción).
- Disponible = `physicalStock − reservedStock`; el stock reservado nunca supera al físico.
- El precio de la venta es el vigente al vender y no cambia después (snapshot).
- Las ventas no se eliminan: se anulan con motivo y se repone el stock.
- Un pedido online reserva stock durante `reservationExpiryHours` (48 h en Aurora, 24 h en Norte Urbano).
- Los datos del sembrado se generaron simulando una línea de tiempo, de modo que reproducir los `stockMovements` da exactamente el stock actual de cada variante.

## 3. Cambios en el modelo

El modelo original de Mi E-Store usa Cloud Firestore (subcolecciones `stores/{storeId}/...`). Al llevarlo a MongoDB cambió lo siguiente:

- **Colecciones planas con `storeId`** en lugar de subcolecciones, con índices que empiezan por `storeId`.
- **`counters` usa `_id = storeId`** y se incrementa con `$inc`/`findOneAndUpdate` dentro de la transacción (en Firestore se hacía con transacciones del cliente).
- **Se agregó `catalogViews`** en `products` para tener un contador sobre el cual demostrar `$inc`.
- **Se quitaron** las colecciones pensadas para el modo sin conexión del POS (`devices`, `conflicts`, `idempotency`) y la copia de lectura `publishedCatalog`: no aplican a este examen y, en MongoDB, el catálogo público se resuelve con `$lookup` (consulta A3 de `scripts/agregaciones.js`). Por eso también se quitaron de `sales` los campos `deviceId`, `deviceDate`, `provisionalNumber` y `source`. En `changeLog` se conserva `source` (`ONLINE`/`OFFLINE`) para poder reincorporar el modo sin conexión.
- **Validación con `$jsonSchema`** en las 12 colecciones (no existía en Firestore).
- **Se agregó un índice único por `code`** en `orders` (además de la colección `orderCodes`).

## 4. Arquitectura

La aplicación (en el examen, `mongosh` con el usuario de aplicación) se conecta con la cadena de conexión del replica set completo; el driver descubre al primario y, ante una caída, redirige las operaciones al nuevo primario tras la elección.

```mermaid
flowchart LR
    APP["Aplicación / scripts<br/>usuario appEstore<br/>(readWrite en mi_e_store)"]
    subgraph RS["Replica set rsEstore (autenticación interna con keyFile)"]
        P["Nodo 1 · PRIMARIO<br/>localhost:27017<br/>priority 2 · datos"]
        S["Nodo 2 · SECUNDARIO<br/>localhost:27018<br/>priority 1 · datos"]
        A["Nodo 3 · ÁRBITRO<br/>localhost:27019<br/>solo vota · sin datos"]
    end
    APP -- "lecturas y escrituras" --> P
    P -- "replicación (oplog)" --> S
    P <-. "heartbeat / votos" .-> A
    S <-. "heartbeat / votos" .-> A
    APP -. "descubre el nuevo primario tras la elección" .-> S
```

*Diagrama:* ![Diagrama de arquitectura](docs/img/arquitectura.png)
*(Captura del diagrama anterior renderizado en GitHub: pendiente de agregar en `docs/img/arquitectura.png`.)*

## 5. Puesta en marcha

Requisitos: MongoDB Server 7.0 o superior, `mongosh`, y `openssl` o PowerShell. Los comandos están en PowerShell (Windows); en Linux/macOS son equivalentes (ver notas). **Todo se ejecuta desde la raíz del repositorio**: las rutas son relativas.

**1. Preparar carpetas y keyFile (los secretos no se suben a Git):**

```powershell
mkdir data\node1, data\node2, data\arbiter, secrets
# keyFile compartido por los 3 nodos (autenticación interna)
$bytes = New-Object byte[] 756; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[Convert]::ToBase64String($bytes) | Set-Content -NoNewline secrets\mongo-keyfile
```

Linux/macOS: `mkdir -p data/node1 data/node2 data/arbiter secrets && openssl rand -base64 756 > secrets/mongo-keyfile && chmod 400 secrets/mongo-keyfile`.

**2. Levantar los tres nodos** (una terminal por nodo, o con `Start-Process`):

```powershell
mongod --config config\mongod-27017.conf   # nodo 1 (primario preferido)
mongod --config config\mongod-27018.conf   # nodo 2 (secundario)
mongod --config config\mongod-27019.conf   # nodo 3 (árbitro)
```

> Si MongoDB corre como servicio de Windows en el puerto 27017, detenelo antes (`net stop MongoDB`).

**3. Iniciar el replica set** (sin usuarios todavía; la excepción de localhost lo permite):

```powershell
mongosh --port 27017 --file scripts\01-init-replica-set.js
```

**4. Crear los usuarios** (las contraseñas van en variables de entorno, nunca en el repositorio; los valores siguientes son solo de ejemplo):

```powershell
$env:ADMIN_PASSWORD = "AdminEjemplo_2026"
$env:APP_PASSWORD   = "AppEjemplo_2026"
mongosh --port 27017 --file scripts\02-create-users.js
```

**5. Crear colecciones con validación, índices y cargar los datos** (con el usuario administrador, que es quien administra la base):

```powershell
$admin = "mongodb://adminEstore:$env:ADMIN_PASSWORD@localhost:27017,localhost:27018,localhost:27019/?replicaSet=rsEstore&authSource=admin"
mongosh $admin --file scripts\03-create-collections.js
mongosh $admin --file scripts\04-create-indexes.js
mongosh $admin --file scripts\05-seed.js
```

Resultado esperado de la carga (cantidad de documentos por colección):

![Carga del seed](docs/img/puesta-en-marcha-seed.png)

**6. Ejecutar consultas, transacción y failover con el usuario de aplicación:**

```powershell
$app = "mongodb://appEstore:$env:APP_PASSWORD@localhost:27017,localhost:27018,localhost:27019/mi_e_store?replicaSet=rsEstore&authSource=mi_e_store"
mongosh $app --file scripts\consultas.js
mongosh $app --file scripts\agregaciones.js      # extra
mongosh $app --file scripts\transaccion.js
mongosh $app --file scripts\insercion-continua.js
```

Para volver a empezar desde cero: detener los tres `mongod`, borrar `data\` y repetir desde el paso 1 (el paso 5 puede repetirse sin borrar nada: vacía y recarga las colecciones).

Los JSON de `scripts/data/` están en *Extended JSON* (`$oid`, `$date`) y se generaron con `node tools/generate-seed.js`; no hace falta volver a generarlos.

## 6. Consultas MQL

Las 8 consultas están en [`scripts/consultas.js`](scripts/consultas.js), comentadas, y se ejecutan con el usuario `appEstore`. Todas filtran por `storeId`.

{{QUERIES}}

## 7. Bitácora del failover

**Procedimiento** (con los tres nodos arriba y `scripts/insercion-continua.js` corriendo):

1. En una terminal: `mongosh $app --file scripts\insercion-continua.js` (inserta un documento cada 500 ms en `failoverProbe` y muestra el primario).
2. En otra terminal, comprobar el estado: `rs.status()` → nodo 1 `PRIMARY`, nodo 2 `SECONDARY`, nodo 3 `ARBITER`.
3. Detener el proceso del primario (Ctrl+C en su terminal o `Stop-Process` sobre el `mongod` del puerto 27017).
4. Observar en el script: unos pocos inserts fallan durante la elección (≈ 10 s) y luego continúan contra el nuevo primario (`localhost:27018`).
5. Verificar con `rs.status()` que el nodo 2 es `PRIMARY` y el nodo 1 aparece caído.
6. Volver a iniciar el nodo 1: se reincorpora como `SECONDARY` (y, por su `priority: 2`, recupera el rol de primario tras una nueva elección).

**Por qué `w: 1` en el script:** con un árbitro, cuando el primario cae queda un solo nodo con datos; una escritura con `w: "majority"` no se puede confirmar. Por eso la transacción (sección 8) se ejecuta con los tres nodos funcionando.

**Cómo se elige el nuevo primario:** el secundario deja de recibir heartbeats del primario durante `electionTimeoutMillis` (10 s por defecto), se postula y pide votos; el árbitro vota aunque no tenga datos. Con 2 de 3 votos, el secundario se convierte en primario.

**Paso 1 · Estado inicial.** `rs.status()` con el nodo 1 `PRIMARY`, el nodo 2 `SECONDARY` y el nodo 3 `ARBITER`: el replica set está sano antes de la prueba.

![Estado inicial del replica set](docs/img/failover-01-estado-inicial.png)

**Paso 2 · Inserción en curso.** El script insertando un documento cada 500 ms contra `primary=localhost:27017`: hay escrituras en marcha antes de la falla.

![Inserción continua corriendo](docs/img/failover-02-insercion-corriendo.png)

**Pasos 3 a 5 · Caída del primario y elección.** Se detiene el proceso del nodo 1 (Ctrl+C en su terminal). Durante la elección el script informa unos `FAIL` y luego vuelve a `OK` con `primary=localhost:27018`. *(Capturas `failover-03-caida-primario.png`, `failover-04-errores-eleccion.png` y `failover-05-nuevo-primario.png`: pendientes.)*

**Paso 6 · Nuevo primario.** Con el nodo 1 detenido, `rs.status()` lo muestra como `(not reachable/healthy)`, y el nodo 2 pasó a `PRIMARY`: el secundario fue elegido con el voto del árbitro.

![rs.status con el nodo 2 como primario](docs/img/failover-06-rs-status-final.png)

**Paso 7 · Reincorporación del nodo 1.** Se vuelve a iniciar `mongod` del puerto 27017 y se reincorpora al replica set.

![Reinicio del nodo 1](docs/img/failover-07-reinicio-nodo1.png)

**Paso 8 · Estado restaurado.** El nodo 1 recupera el rol de primario (por su `priority: 2`) y el nodo 2 vuelve a ser `SECONDARY`.

![Replica set restaurado](docs/img/failover-08-restaurado.png)


## 8. Transacción ACID

**Proceso crítico elegido: registrar una venta.** Debe descontar el stock de cada variante, crear sus movimientos, tomar el número correlativo, insertar la venta y escribir la auditoría **todo o nada**. Una venta sin descuento de stock (o al revés) dejaría el inventario inconsistente. Una transacción multi-documento necesita un replica set porque se apoya en el oplog y en snapshots coordinados entre nodos; en un `mongod` standalone no existe.

El script completo y comentado está en [`scripts/transaccion.js`](scripts/transaccion.js). Fragmento central:

```js
const session = db.getMongo().startSession();
const sdb = session.getDatabase('mi_e_store');   // ALL operations go through the session
session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
try {
  // atomic guard: decrease only if available stock >= quantity
  const r = sdb.variants.updateOne(
    { _id: variant._id, storeId, active: true,
      $expr: { $gte: [{ $subtract: ['$physicalStock', '$reservedStock'] }, quantity] } },
    { $inc: { physicalStock: -quantity } });
  if (r.matchedCount === 0) throw new Error('Insufficient available stock');
  // ... stockMovements, counters ($inc), sales, changeLog
  session.commitTransaction();
} catch (e) {
  session.abortTransaction();   // rollback
  throw e;
}
```

- **Escenario de éxito:** dos ítems con stock suficiente → `commitTransaction()`. Antes/después: baja el `physicalStock` de ambas variantes, +1 venta, +2 movimientos, el contador sube en 1.
- **Escenario de fallo provocado:** el primer ítem se descuenta dentro de la transacción y el segundo pide más unidades que las disponibles → se rompe la regla "stock nunca negativo" → `abortTransaction()`. Antes/después: **idénticos**, incluyendo la variante del primer ítem.

**Escenario 1 · Éxito.** Antes de la transacción: `AUR-01-BLA-L` con stock 24, `AUR-01-BLA-M` con 16, 14 ventas, 80 movimientos y contador de ventas en 14. Después del `commitTransaction()`: stock 23 y 14, 15 ventas, 82 movimientos y contador en 15. Todo cambió a la vez, o sea que la transacción se confirmó completa.

![Transacción: escenario de éxito](docs/img/transaccion-01-exito.png)

**Escenario 2 · Fallo provocado.** El segundo ítem pide 100000 unidades, lo que viola la regla "el stock nunca es negativo": se ejecuta `abortTransaction()` y el mensaje de error aparece en pantalla. Las líneas `before` y `after` son idénticas (incluido el stock de `AUR-01-BLA-L`, cuyo descuento se había hecho dentro de la transacción), o sea que la base quedó intacta.

![Transacción: escenario de fallo](docs/img/transaccion-02-fallo.png)


## 9. Reporte de seguridad

- **Autorización obligatoria:** `security.authorization: enabled` en los tres archivos de `config/` (`mongod-27017.conf`, `-27018`, `-27019`).
- **Autenticación entre nodos:** `security.keyFile: ./secrets/mongo-keyfile`, el mismo archivo en los tres nodos. El archivo y las contraseñas **no están en el repositorio** (`.gitignore` excluye `secrets/` y `data/`); las contraseñas del README son ejemplos.
- **Roles creados** (`scripts/02-create-users.js`):

| Usuario | Rol | Alcance | Uso |
|---|---|---|---|
| `adminEstore` | `root` en `admin` | Todo el servidor | Solo administración: crear colecciones, índices y cargar datos |
| `appEstore` | `readWrite` en `mi_e_store` | Solo la base del proyecto | Todo lo que hace la aplicación: consultas, transacción, failover |

- **Mínimo privilegio:** `appEstore` puede leer y escribir documentos de `mi_e_store`, pero no crear usuarios, no administrar índices ni colecciones, y no ve `admin`, `local` ni `config`. Si una credencial de la aplicación se filtra, el daño queda limitado a los datos de esa base.
- **Acceso anónimo rechazado:** conectarse sin credenciales y ejecutar una operación debe fallar con `Unauthorized`:

```powershell
mongosh --port 27017 --eval "db.getSiblingDB('mi_e_store').stores.find().toArray()"
# MongoServerError: Command find requires authentication
```

**Acceso anónimo rechazado.** Una conexión sin credenciales que intenta leer `stores` recibe `Command find requires authentication`: la autorización está activa.

![Acceso anónimo rechazado](docs/img/seguridad-01-anonimo-rechazado.png)

**Usuario de aplicación.** `appEstore` lee correctamente los comercios de `mi_e_store`, pero `db.getUsers()` falla con `not authorized`: tiene permisos de lectura y escritura, no de administración.

![Usuario de aplicación: lectura permitida, administración rechazada](docs/img/seguridad-02-usuario-app.png)


**Por qué ya no es vulnerable a los ataques a servidores expuestos sin autenticación:** los ataques masivos contra MongoDB (borrado de bases con pedido de rescate, robo de datos) aprovecharon instalaciones con el puerto abierto a internet y sin autenticación, donde cualquiera podía leer, modificar o borrar todo. Aquí, sin credenciales válidas no se puede ejecutar ninguna operación; cada usuario tiene solo los permisos que necesita; los nodos se autentican entre sí con el keyFile, así que no se puede sumar un nodo falso al replica set; y `bindIp: 127.0.0.1` no expone los puertos a la red. En un despliegue real se sumarían TLS y firewall.

## 10. Conclusiones

**Aprendizajes:**

- Elegir anidar o referenciar a partir de los patrones de acceso (qué se lee junto, qué crece sin límite, qué cambia seguido) es lo que más pesa en el diseño.
- El snapshot de precios en las ventas resuelve el historial sin `$lookup`.
- Un árbitro da tolerancia a la caída de un nodo con costo bajo, pero limita las garantías de escritura mientras falta un nodo con datos: `w: "majority"` deja de ser confirmable.
- Las transacciones exigen un replica set y que **todas** las operaciones pasen por la sesión; `$expr` permite hacer atómica la regla de stock disponible.
- La seguridad es por capas: autorización, keyFile, mínimo privilegio y secretos fuera del repositorio.

**Mejoras para una próxima versión:**

- Reemplazar el árbitro por un tercer nodo con datos (PSS) para poder usar `w: "majority"` también con un nodo caído.
- Agregar TLS entre nodos y con los clientes, y roles personalizados por función (por ejemplo, un rol que no pueda borrar ventas).
- Reintroducir el modo sin conexión del POS (`devices`, `conflicts`, `idempotency` con índice TTL) y evaluar *sharding* por `storeId` si crece el número de comercios.
- Pasar los pedidos vencidos a un proceso programado que libere las reservas (hoy la consulta A4 los detecta).
