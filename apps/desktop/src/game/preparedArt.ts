/** Shared, bounded image preparation. Loading alone is not enough: decode before reveal. */
export class PreparedArt {
  private entries = new Map<string, { promise: Promise<boolean>; ready: boolean; image?: HTMLImageElement }>();

  constructor(private createImage: () => HTMLImageElement = () => new Image()) {}

  ready(url: string | undefined): boolean {
    return !!url && this.entries.get(url)?.ready === true;
  }

  prepare(url: string): Promise<boolean> {
    const cached = this.entries.get(url);
    if (cached) return cached.promise;
    const entry: { promise: Promise<boolean>; ready: boolean; image?: HTMLImageElement } = { promise: Promise.resolve(false), ready: false };
    entry.promise = new Promise<boolean>((resolve) => {
      const image = this.createImage();
      let finished = false;
      const finish = (ok: boolean) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        image.onload = image.onerror = null;
        entry.ready = ok;
        // Keep successful decoded resources alive within the bounded cache.
        if (ok) entry.image = image;
        resolve(ok);
      };
      // Bound hanging requests too, so their closures and images can be released.
      const timeout = setTimeout(() => finish(false), 15_000);
      image.decoding = 'async';
      image.onload = () => {
        if (typeof image.decode === 'function') image.decode().then(() => finish(true), () => finish(false));
        else finish(image.naturalWidth > 0);
      };
      image.onerror = () => finish(false);
      image.src = url;
    });
    this.entries.set(url, entry);
    if (this.entries.size > 128) this.entries.delete(this.entries.keys().next().value!);
    return entry.promise;
  }
}

export const preparedArt = new PreparedArt();

/** A cancellable deadline for presentation, independent of the shared image requests. */
export function waitForArt(urls: readonly string[], signal: AbortSignal, cache = preparedArt): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    if (signal.aborted) return finish();
    signal.addEventListener('abort', finish, { once: true });
    timer = setTimeout(finish, 1500);
    Promise.all([...new Set(urls)].map((url) => cache.prepare(url))).then(finish);
  });
}
