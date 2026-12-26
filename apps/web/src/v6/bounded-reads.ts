/** A small shared FIFO gate for native roster reads, independent of the UI. */
export class BoundedReads {
  private active = 0;
  private readonly waiters: Array<()=>void> = [];
  constructor(private readonly limit = 4) {}
  private async acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.active < this.limit) { this.active++; return; }
    await new Promise<void>((resolve,reject)=>{
      const remove=()=>{ const i=this.waiters.indexOf(start);if(i>=0)this.waiters.splice(i,1); };
      const abort=()=>{remove();reject(signal.reason);};
      const start=()=>{signal.removeEventListener('abort',abort);resolve();};
      this.waiters.push(start);
      signal.addEventListener('abort',abort,{once:true});
      if(signal.aborted)abort();
    });
  }
  private release() {
    const waiting=this.waiters.shift();
    if(waiting) waiting();
    else this.active--;
  }
  async run<T>(signal:AbortSignal, read:()=>Promise<T>):Promise<T> {
    await this.acquire(signal);
    try { signal.throwIfAborted();return await read(); }
    finally {this.release();}
  }
}
