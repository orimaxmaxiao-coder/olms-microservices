// MySQL helper (each service has its OWN MySQL database)
import fs from 'fs';
import mysql from 'mysql2/promise';

export let pool;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function initDb(schemaFile) {
  const config = {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME,
    timezone: 'Z',
    decimalNumbers: true,
    multipleStatements: true
  };
  // MySQL may still be starting: retry for about a minute
  for (let i = 1; ; i++) {
    try {
      pool = mysql.createPool({ ...config, connectionLimit: 10 });
      await pool.query('SELECT 1');
      break;
    } catch (err) {
      if (i >= 30) throw err;
      console.log(`[db] waiting for MySQL (${err.code || err.message})...`);
      await sleep(2000);
    }
  }
  await pool.query(fs.readFileSync(schemaFile, 'utf8'));
  console.log(`[db] connected to ${config.host}/${config.database}`);
}

export async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

export async function one(sql, params = []) {
  return (await query(sql, params))[0] || null;
}

// Add a column to an existing table only if it is missing.
// (CREATE TABLE IF NOT EXISTS does not change tables that already exist,
//  so databases created by the older version get the new columns here.)
export async function ensureColumn(table, column, definition) {
  const found = await one(
    'SELECT 1 AS ok FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?',
    [table, column]);
  if (!found) {
    await query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    console.log(`[db] added column ${table}.${column}`);
  }
}
