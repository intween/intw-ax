import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const oleMagic = 'd0cf11e0a1b11ae1';
const maxBytes = 4 * 1024 * 1024;

export function hwpToText(input) {
  if (input.length < 512 || input.length > maxBytes || Buffer.from(input.subarray(0, 8)).toString('hex') !== oleMagic) {
    throw new Error('4MB 이하의 유효한 HWP 5 파일을 선택해 주세요.');
  }
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(process.cwd(), 'modules', 'rfp', 'hwp-worker.cjs'), {
      workerData: input,
      resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16 },
    });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('HWP 본문 처리 한도를 초과했습니다.'));
    }, 3000);
    worker.once('message', (message) => {
      clearTimeout(timer);
      if (message.error) reject(new Error(message.error));
      else resolve(message.text);
    });
    worker.once('error', () => {
      clearTimeout(timer);
      reject(new Error('HWP 본문을 읽을 수 없습니다.'));
    });
    worker.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('HWP 본문을 읽을 수 없습니다.'));
    });
  });
}
