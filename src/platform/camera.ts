/**
 * Camera for the offline barcode scanner and the label (OCR) scanner.
 *
 * Status: not implemented yet. `camera.device.ts` rejects with `NotImplementedError`; the scanner
 * tickets fill it in. Web (`camera.device.web.ts`) rejects. The live preview will be a
 * React component that the scanner ticket adds next to this interface; this file only
 * covers what does not need a view.
 *
 * Planned library (a plan, not a decision; the scanner ticket decides):
 * a local Expo module on AndroidX CameraX (`androidx.camera`, Apache-2.0) for preview and
 * capture, with `zxing-cpp` (Apache-2.0) decoding barcodes on the device, as the ticket
 * list says (ZXing / zxing-cpp). Open source, no Google Play services, no network. Not
 * `expo-camera` or `react-native-vision-camera` for scanning: on Android both decode
 * barcodes with Google ML Kit, which is closed source. Label OCR (Tesseract) is a later,
 * separate choice. Captured photos go to temp files (see `files.ts`) and are deleted right
 * after scanning.
 */
import type { Capability, PermissionState } from './common';
import type { TempFile } from './files';

/** Formats the food scanner needs (EAN/UPC on packaging). */
export type BarcodeFormat = 'ean-13' | 'ean-8' | 'upc-a' | 'upc-e';

export type Barcode = {
  format: BarcodeFormat;
  /** The digits as printed, before GTIN-14 normalisation. */
  value: string;
};

export interface Camera extends Capability {
  getPermission(): Promise<PermissionState>;
  requestPermission(): Promise<PermissionState>;
  /** Take one photo into a new temp file. The caller deletes it when done. */
  capturePhoto(): Promise<TempFile>;
  /** Decode barcodes in an image file (`file://` URI), on the device. Empty if none. */
  decodeBarcodes(imageUri: string, formats?: BarcodeFormat[]): Promise<Barcode[]>;
}
