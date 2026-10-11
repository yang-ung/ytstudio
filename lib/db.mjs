import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { dataDir } from './paths.mjs';

let db;
export function openDb() {
  if (db) return db;
  mkdirSync(dataDir(), { recursive: true });
  db = new DatabaseSync(join(dataDir(), 'ytstudio.db'));
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_id TEXT NOT NULL,
      format TEXT NOT NULL CHECK (format IN ('short','long')),
      topic TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'idle',
      step TEXT NOT NULL DEFAULT 'new',
      error TEXT,
      data TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );`);
  return db;
}

export function closeDb() { db?.close(); db = undefined; }

const toProject = row => row && ({
  id: row.id, templateId: row.template_id, format: row.format, topic: row.topic, source: row.source, notes: row.notes,
  status: row.status, step: row.step, error: row.error, data: JSON.parse(row.data),
  createdAt: row.created_at, updatedAt: row.updated_at,
});

export function createProject({ templateId, format, topic, source = '', notes = '' }) {
  const r = openDb().prepare('INSERT INTO projects (template_id, format, topic, source, notes) VALUES (?, ?, ?, ?, ?)')
    .run(templateId, format, topic, source, notes);
  return getProject(Number(r.lastInsertRowid));
}

export const getProject = id => toProject(openDb().prepare('SELECT * FROM projects WHERE id = ?').get(id));
export const listProjects = () => openDb().prepare('SELECT * FROM projects ORDER BY id DESC').all().map(toProject);

export function saveProject(p) {
  openDb().prepare(`UPDATE projects SET topic = ?, source = ?, notes = ?, status = ?, step = ?, error = ?, data = ?, updated_at = datetime('now') WHERE id = ?`)
    .run(p.topic, p.source, p.notes, p.status, p.step, p.error ?? null, JSON.stringify(p.data), p.id);
  return getProject(p.id);
}

export const deleteProject = id => openDb().prepare('DELETE FROM projects WHERE id = ?').run(id);
