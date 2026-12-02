// Initiates the 3-node replica set: primary (27017), secondary (27018), arbiter (27019).
// Run ONCE, right after starting the three mongod processes (no user exists yet,
// so the localhost exception allows it):
//   mongosh --port 27017 --file scripts/01-init-replica-set.js
// Node 1 has priority 2 so it is the preferred primary at startup.
const cfg = {
  _id: 'rsEstore',
  members: [
    { _id: 0, host: 'localhost:27017', priority: 2 },
    { _id: 1, host: 'localhost:27018', priority: 1 },
    { _id: 2, host: 'localhost:27019', arbiterOnly: true },
  ],
};
printjson(rs.initiate(cfg));
print('Waiting for a primary to be elected...');
while (!db.hello().isWritablePrimary) { sleep(500); }
print('Primary ready: ' + db.hello().me);
