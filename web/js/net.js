// WebSocket client of contract section 4: request/response by `rid`, pushes, reconnection.

export class Net {
  /** `query`: which project, for the address of the socket. */
  constructor({ onStatus, onPush, query = '' }) {
    this.query = query;
    this.onStatus = onStatus; this.onPush = onPush;
    this.rid = 0; this.pending = new Map(); this.tries = 0; this.ws = null; this.timer = 0;
  }

  connect() {
    clearTimeout(this.timer);
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws${this.query}`);
    ws.onopen = () => { this.tries = 0; this.onStatus('online'); };
    ws.onmessage = e => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'res') {
        const done = this.pending.get(m.rid);
        this.pending.delete(m.rid);
        done?.(m.res);
      } else this.onPush(m);
    };
    ws.onclose = () => { if (this.ws === ws) this.lost(); };
  }

  lost() {
    this.ws = null;
    for (const done of this.pending.values()) done(OFFLINE);
    this.pending.clear();
    this.onStatus('offline');
    this.timer = setTimeout(() => this.retry(), Math.min(8000, 500 * 2 ** this.tries++));
  }

  /** A restarted server has a new token: loading the page again renews the cookie. */
  async retry() {
    clearTimeout(this.timer);
    if (this.ws) return;
    try { await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(4000) }); } catch { /* still down */ }
    if (!this.ws) this.connect();
  }

  send(msg) {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.resolve(OFFLINE);
    const rid = ++this.rid;
    return new Promise(done => {
      this.pending.set(rid, done);
      this.ws.send(JSON.stringify({ ...msg, rid }));
    });
  }
}

const OFFLINE = { ok: false, error: { code: 'offline', message: '' } };
