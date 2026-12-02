// Creates the two users required by the exam (least privilege).
// Run on the PRIMARY. Passwords come from environment variables, never from the repo:
//   $env:ADMIN_PASSWORD="..." ; $env:APP_PASSWORD="..."   (PowerShell)
//   mongosh --port 27017 --file scripts/02-create-users.js
// The first admin can be created through the localhost exception (no auth needed yet).
const adminPwd = process.env.ADMIN_PASSWORD;
const appPwd = process.env.APP_PASSWORD;
if (!adminPwd || !appPwd) { throw new Error('Set ADMIN_PASSWORD and APP_PASSWORD environment variables first'); }

const admin = db.getSiblingDB('admin');
admin.createUser({
  user: 'adminEstore',
  pwd: adminPwd,
  roles: [{ role: 'root', db: 'admin' }],
});

// Application user: read/write ONLY on the project database. No access to admin/local/config.
db.getSiblingDB('mi_e_store').createUser({
  user: 'appEstore',
  pwd: appPwd,
  roles: [{ role: 'readWrite', db: 'mi_e_store' }],
});

// With an arbiter, w:"majority" cannot be acknowledged when the primary is down.
// Make the cluster default explicit (reads use "local"; writes w:1 unless a script asks otherwise).
// The transaction script asks for w:"majority" explicitly, with all 3 nodes running.
// Authenticate first because creating the admin closed the localhost exception.
admin.auth('adminEstore', adminPwd);
printjson(admin.runCommand({ setDefaultRWConcern: 1, defaultWriteConcern: { w: 1 }, defaultReadConcern: { level: 'local' } }));
print('Users created: adminEstore (root), appEstore (readWrite on mi_e_store)');
