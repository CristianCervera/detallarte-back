#!/usr/bin/env node
// Genera el hash de una contraseña para ADMIN_PASSWORD: npm run hash-password -- "mi contraseña"
import { hashPassword } from '../src/auth.js';

const pw = process.argv[2];
if (!pw) { console.error('Uso: npm run hash-password -- "contraseña"'); process.exit(1); }
console.log(await hashPassword(pw));
