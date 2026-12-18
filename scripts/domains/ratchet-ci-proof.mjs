#!/usr/bin/env node
import { verifyDomains } from './gauntlet.mjs';

const report = await verifyDomains({ ratchet: true });
console.log(JSON.stringify(report));
if (!report.ok) process.exitCode = 1;
