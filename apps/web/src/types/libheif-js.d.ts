declare module "libheif-js/libheif-wasm/libheif-bundle.mjs" {
  /**
   * libheif with its WebAssembly binary inlined, usable once returned. The
   * shape is described structurally by `Libheif` in src/shared/heic-pixels.
   */
  const createLibheif: () => {
    readonly HeifDecoder: new () => {
      decode(bytes: Uint8Array): Array<{
        get_width(): number;
        get_height(): number;
        display(
          target: { data: Uint8ClampedArray; width: number; height: number },
          done: (result: { data: Uint8ClampedArray } | null) => void,
        ): void;
        free(): void;
      }>;
      readonly decoder: { delete(): void };
    };
  };
  export default createLibheif;
}
