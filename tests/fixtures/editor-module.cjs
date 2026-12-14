'use strict';
const { register } = require('node:module'),
  { pathToFileURL } = require('node:url');
register(pathToFileURL(require.resolve('./editor-paths.mjs')));
module.exports = name => import('/editor/' + name + '.js');
