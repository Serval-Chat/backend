const { Module } = require('node:module');

// ESM-only package; Jest can't require it, so load it with Node's own loader.
const loader = new Module(__filename);
loader.filename = __filename;
loader.paths = Module._nodeModulePaths(__dirname);

module.exports = loader.require('@contentauth/c2pa-node');
