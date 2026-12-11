declare module '@mkkellogg/gaussian-splats-3d' {
  import type * as THREE from 'three';

  export const SceneFormat: {
    readonly Splat: 0;
    readonly KSplat: 1;
    readonly Ply: 2;
    readonly Spz: 3;
  };

  export const RenderMode: {
    readonly Always: number;
    readonly OnChange: number;
    readonly Never: number;
  };

  export const SceneRevealMode: {
    readonly Default: number;
    readonly Gradual: number;
    readonly Instant: number;
  };

  export const SplatRenderMode: {
    readonly ThreeD: number;
    readonly TwoD: number;
  };

  export interface ViewerOptions {
    cameraUp?: [number, number, number];
    initialCameraPosition?: [number, number, number];
    initialCameraLookAt?: [number, number, number];
    selfDrivenMode?: boolean;
    useBuiltInControls?: boolean;
    rootElement?: HTMLElement;
    ignoreDevicePixelRatio?: boolean;
    threeScene?: THREE.Scene;
    renderer?: THREE.WebGLRenderer;
    camera?: THREE.Camera;
    gpuAcceleratedSort?: boolean;
    integerBasedSort?: boolean;
    sharedMemoryForWorkers?: boolean;
    renderMode?: number;
    sceneRevealMode?: number;
    splatRenderMode?: number;
    antialiased?: boolean;
  }

  export interface AddSplatSceneOptions {
    format?: number;
    showLoadingUI?: boolean;
    progressiveLoad?: boolean;
    position?: [number, number, number];
    rotation?: [number, number, number, number];
    scale?: [number, number, number];
    splatAlphaRemovalThreshold?: number;
    onProgress?: (
      percentComplete: number,
      percentCompleteLabel?: string,
      loaderStatus?: number
    ) => void;
  }

  export class Viewer {
    controls: {
      target: THREE.Vector3;
      update: () => void;
      reset?: () => void;
    } | null;
    camera: THREE.Camera | null;
    constructor(options?: ViewerOptions);
    addSplatScene(path: string, options?: AddSplatSceneOptions): Promise<void>;
    start(): void;
    stop(): void;
    forceRenderNextFrame(): void;
    dispose(): Promise<void>;
  }
}
