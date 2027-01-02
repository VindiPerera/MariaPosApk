import { requireOptionalNativeModule } from 'expo';

export interface PairedDevice { name: string; address: string; isPrinter: boolean }
export interface PrintJob {
  address: string;
  /** Path of a PDF with one narrow column. Empty: only opens the cash drawer. */
  pdf: string;
  /** Dots across the paper: 576 on 80 mm, 384 on 58 mm. */
  dots: number;
  /** Empty edge of the PDF that is left out on both sides, as a part of its width. */
  trim: number;
  cut: boolean;
  drawer: boolean;
}

interface PrinterNative {
  getPairedDevices(): Promise<PairedDevice[]>;
  print(job: PrintJob): Promise<void>;
  /** Makes one PNG of all pages of a PDF, and returns its path. */
  toPicture(pdf: string): Promise<string>;
}

/** Bluetooth receipt printers (ESC/POS). null where the native part is missing, such as in tests. */
export const Printer = requireOptionalNativeModule<PrinterNative>('Printer');
