import {
  convertSourceToTemplate,
  convertSourceToTemplateSmart,
  type DecodedTemplateSource,
  type TemplateConvertOptions,
  type TemplateVariant,
} from '../templates/TemplateProcessor';

interface WorkerConvertRequest {
  jobId: number;
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
  detectedPreset: DecodedTemplateSource['detectedPreset'];
  rgbaBuffer: ArrayBuffer;
  targetWidth: number;
  x: number;
  y: number;
  disabledColors: number[];
  smart: boolean;
  variant: TemplateVariant;
  options: TemplateConvertOptions;
}

self.onmessage = (e: MessageEvent<WorkerConvertRequest>) => {
  const req = e.data;
  if (!req || typeof req.jobId !== 'number') return;
  try {
    const source: DecodedTemplateSource = {
      fileName: req.fileName,
      naturalWidth: req.naturalWidth,
      naturalHeight: req.naturalHeight,
      rgba: new Uint8ClampedArray(req.rgbaBuffer),
      origPreviewUrl: '',
      detectedPreset: req.detectedPreset,
    };

    const result = req.smart
      ? convertSourceToTemplateSmart(source, req.targetWidth, req.x, req.y, req.disabledColors, req.variant, req.options)
      : convertSourceToTemplate(source, req.targetWidth, req.x, req.y, req.disabledColors, req.options);

    const pixelsBuf = result.template.pixels.buffer;
    (self as unknown as Worker).postMessage(
      {
        ok: true,
        jobId: req.jobId,
        template: {
          ...result.template,
          pixels: undefined,
        },
        pixelsBuffer: pixelsBuf,
        stats: result.stats,
      },
      [pixelsBuf]
    );
  } catch (err) {
    (self as unknown as Worker).postMessage({
      ok: false,
      jobId: req.jobId,
      error: err instanceof Error ? err.message : 'Erreur worker de conversion.',
    });
  }
};
