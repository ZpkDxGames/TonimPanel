/** Bounded, session-only route positions. Never store player data or drafts. */
export class RoutePositions {
  private readonly values = new Map<string, number>();
  constructor(private readonly maximum = 40) {}
  remember(route: string, position: number) {
    this.values.delete(route);
    this.values.set(route, Number.isFinite(position) ? Math.max(0, position) : 0);
    while (this.values.size > this.maximum) {
      const oldest = this.values.keys().next().value;
      if (oldest === undefined) break;
      this.values.delete(oldest);
    }
  }
  position(route: string) { return this.values.get(route) ?? 0; }
  clear() { this.values.clear(); }
}
