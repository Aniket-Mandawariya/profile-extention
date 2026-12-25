import fs from 'node:fs';
import path from 'node:path';

export class DataStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.uploadsDir = path.join(dataDir, 'uploads');
    this.dbPath = path.join(dataDir, 'db.json');
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    if (!fs.existsSync(this.dbPath)) {
      this._write({
        connections: {},
        oauthStates: {},
        jobs: []
      });
    }
  }

  _read() {
    try {
      const raw = fs.readFileSync(this.dbPath, 'utf8');
      const parsed = JSON.parse(raw);
      return {
        connections: parsed.connections || {},
        oauthStates: parsed.oauthStates || {},
        jobs: Array.isArray(parsed.jobs) ? parsed.jobs : []
      };
    } catch {
      return { connections: {}, oauthStates: {}, jobs: [] };
    }
  }

  _write(data) {
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.dbPath);
  }

  getConnection(platform) {
    return this._read().connections[platform] || null;
  }

  getAllConnectionsPublic() {
    const { connections } = this._read();
    const out = {};
    for (const platform of ['youtube', 'instagram', 'linkedin']) {
      const c = connections[platform];
      out[platform] = c
        ? {
            connected: true,
            accountName: c.accountName || platform,
            connectedAt: c.connectedAt,
            expiresAt: c.expiresAt || null
          }
        : { connected: false };
    }
    return out;
  }

  saveConnection(platform, tokenData) {
    const db = this._read();
    db.connections[platform] = {
      ...tokenData,
      connectedAt: new Date().toISOString()
    };
    this._write(db);
  }

  removeConnection(platform) {
    const db = this._read();
    delete db.connections[platform];
    this._write(db);
  }

  saveOAuthState(state, payload) {
    const db = this._read();
    db.oauthStates[state] = { ...payload, createdAt: Date.now() };
    // Prune states older than 15 minutes
    const cutoff = Date.now() - 15 * 60 * 1000;
    for (const [k, v] of Object.entries(db.oauthStates)) {
      if ((v.createdAt || 0) < cutoff) delete db.oauthStates[k];
    }
    this._write(db);
  }

  consumeOAuthState(state) {
    const db = this._read();
    const found = db.oauthStates[state] || null;
    if (found) {
      delete db.oauthStates[state];
      this._write(db);
    }
    return found;
  }

  addJob(job) {
    const db = this._read();
    db.jobs.unshift(job);
    db.jobs = db.jobs.slice(0, 100);
    this._write(db);
    return job;
  }

  updateJob(id, patch) {
    const db = this._read();
    const idx = db.jobs.findIndex((j) => j.id === id);
    if (idx === -1) return null;
    db.jobs[idx] = { ...db.jobs[idx], ...patch, updatedAt: new Date().toISOString() };
    this._write(db);
    return db.jobs[idx];
  }

  listJobs() {
    return this._read().jobs;
  }

  deleteJob(id) {
    const db = this._read();
    const job = db.jobs.find((j) => j.id === id);
    db.jobs = db.jobs.filter((j) => j.id !== id);
    this._write(db);
    if (job?.mediaPath && fs.existsSync(job.mediaPath)) {
      try {
        fs.unlinkSync(job.mediaPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    return Boolean(job);
  }
}
