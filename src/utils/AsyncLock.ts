export class AsyncLock {
  private locked = false;
  private waiters: Array<() => void> = [];
  async acquire<T>(fn: () => T | Promise<T>): Promise<T> {
    await this.lock();
    try {
      return await fn();
    } finally {
      this.unlock();
    }
  }
  private lock(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve();
    }
    return new Promise(resolve => { this.waiters.push(resolve); });
  }
  private unlock(): void {
    if (this.waiters.length > 0) {
      const next = this.waiters.shift();
      if (next) { next(); }
    } else { this.locked = false; }
  }
}
