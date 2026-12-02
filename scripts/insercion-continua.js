// Continuous insertion for the failover test (exam section 7).
// Inserts one document every 500 ms into "failoverProbe" using the FULL replica set
// connection string, so the driver finds the new primary by itself after the election.
//   mongosh "mongodb://appEstore:<APP_PASSWORD>@localhost:27017,localhost:27018,localhost:27019/mi_e_store?replicaSet=rsEstore&authSource=mi_e_store" --file scripts/insercion-continua.js
// While it runs, stop the PRIMARY process (Ctrl+C in its terminal, or kill the mongod
// process) and watch the log: a few inserts fail during the election, then continue
// against the new primary.
// Write concern is w:1 on purpose: with an arbiter, once the primary is down only ONE
// data-bearing node is left and w:"majority" (2 data-bearing acks) can never be confirmed.
const probe = db.getSiblingDB('mi_e_store').getCollection('failoverProbe');
const maxInserts = Number(process.env.MAX_INSERTS || 240); // 240 x 0.5 s = 2 minutes
let ok = 0, failed = 0;

for (let n = 1; n <= maxInserts; n++) {
  const t = new Date();
  try {
    probe.insertOne({ n, createdAt: t, note: 'failover probe (fictional data)' }, { writeConcern: { w: 1 } });
    ok++;
    let primary = '?';
    try { primary = db.hello().primary; } catch (e) { /* hello may fail during election */ }
    print(`${t.toISOString()}  #${n}  OK    primary=${primary}`);
  } catch (e) {
    failed++;
    print(`${t.toISOString()}  #${n}  FAIL  ${e.codeName || e.name}: ${String(e.message).slice(0, 80)}`);
  }
  sleep(500);
}
print(`Done. inserted=${ok} failed=${failed} stored=${probe.countDocuments({})}`);
