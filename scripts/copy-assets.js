/**
 * Copies node icons into dist/ so n8n can load them.
 * (Plain-node replacement for the gulp "build:icons" task in n8n-nodes-starter.)
 */
'use strict';

const { cpSync, mkdirSync } = require('fs');
const { join } = require('path');

const root = join(__dirname, '..');

mkdirSync(join(root, 'dist', 'nodes', 'VectoSolve'), { recursive: true });
cpSync(
	join(root, 'nodes', 'VectoSolve', 'vectosolve.svg'),
	join(root, 'dist', 'nodes', 'VectoSolve', 'vectosolve.svg'),
);

console.log('Icons copied to dist/.');
