// yargs@17 ships an extensionless CJS file ("yargs/yargs") while declaring
// "type": "module". Node >= 22 then loads it as ESM and require('yargs/yargs')
// (used by @puppeteer/browsers) throws "require is not defined in ES module
// scope". This script copies the file to yargs.cjs and points the "require"
// export condition at it. Runs on postinstall so npm install can't undo it.
const fs = require('fs');
const path = require('path');

const yargsDir = path.join(__dirname, '..', 'node_modules', 'yargs');
const pkgFile = path.join(yargsDir, 'package.json');
const legacyFile = path.join(yargsDir, 'yargs');
const cjsFile = path.join(yargsDir, 'yargs.cjs');

if (!fs.existsSync(pkgFile) || !fs.existsSync(legacyFile)) {
  console.log('fix-yargs-node26: yargs not installed, nothing to do.');
  process.exit(0);
}

const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
if (!fs.existsSync(cjsFile)) {
  fs.copyFileSync(legacyFile, cjsFile);
}

const entry = pkg.exports && pkg.exports['./yargs'];
const needsPatch = JSON.stringify(entry || '').includes('"./yargs"');
if (needsPatch) {
  pkg.exports['./yargs'] = { import: './yargs.mjs', require: './yargs.cjs' };
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));
  console.log('fix-yargs-node26: patched yargs exports for Node 26.');
} else {
  console.log('fix-yargs-node26: already patched.');
}
