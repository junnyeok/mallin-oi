import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareVideo, getPreparedDuration } from '../assets/js/modules/video-prepare.js';
import {
  BufferTarget,
  EncodedPacket,
  EncodedVideoPacketSource,
  Output,
  WebMOutputFormat,
} from '../assets/vendor/mediabunny-1.66.8/mediabunny.min.js';

// Generate a real WebM with a 16×16 black VP8 keyframe once per second.
// The fixture has no dependency on camera permissions or a native encoder.
async function video(seconds, options = {}) {
  const packet = Buffer.from('1002009d012a100010000047088585889984880202000c0d6000feffab5080', 'hex');
  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });
  const source = new EncodedVideoPacketSource('vp8');
  output.addVideoTrack(source, { frameRate: 1 });
  await output.start();
  for (let i = 0; i < seconds; i++) {
    await source.add(
      new EncodedPacket(packet, 'key', i, 1),
      i === 0
        ? {
            decoderConfig: { codec: 'vp8', codedWidth: 16, codedHeight: 16 },
          }
        : undefined,
    );
  }
  await output.finalize();
  const parts = [target.buffer];
  if (options.padding) parts.push(new Uint8Array(options.padding));
  return new File(parts, options.name ?? '동영상.webm', { type: options.type ?? 'video/webm' });
}

test('shared video preparation measures full clips and accepts 10:00 but rejects 10:01', async () => {
  const accepted = await video(600);
  const tooLong = await video(601);
  const progress = [];
  assert.equal(getPreparedDuration(accepted), undefined);
  assert.equal(await prepareVideo(accepted, { onProgress: (n) => progress.push(n) }), accepted);
  assert.equal(getPreparedDuration(accepted), 600);
  assert.equal(progress[0], 0);
  assert.equal(progress.at(-1), 1);
  await assert.rejects(prepareVideo(tooLong), /10분/);
  assert.equal(getPreparedDuration(tooLong), undefined);
});

test('normalizes missing MIME and suffix while keeping original bytes', async () => {
  const input = await video(1, { name: '촬영본.bin', type: '' });
  const result = await prepareVideo(input);
  assert.equal(result.name, '촬영본.webm');
  assert.equal(result.type, 'video/webm');
  assert.deepEqual(await result.arrayBuffer(), await input.arrayBuffer());
  assert.equal(getPreparedDuration(result), 1);
});

test('rejects zero bytes, unmeasurable video, more than 1 GiB or an aborted operation', async () => {
  await assert.rejects(prepareVideo(new File([], 'empty.mp4')), /빈 동영상/);
  await assert.rejects(prepareVideo(new File(['broken'], 'broken.mp4')), /길이를 확인하지 못했어/);
  await assert.rejects(prepareVideo({ size: 1024 ** 3 + 1 }), /1GB/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(prepareVideo(await video(2), { signal: controller.signal }), {
    name: 'AbortError',
  });
});

test('when no browser encoder is available, a measured large clip is returned with a warning', async () => {
  const input = await video(2, { padding: 9 * 1024 ** 2 });
  const progress = [];
  const result = await prepareVideo(input, {
    onProgress: (n, message) => progress.push({ n, message }),
  });
  assert.equal(result, input);
  assert.equal(getPreparedDuration(result), 2);
  assert.equal(progress.at(-1).n, 1);
  assert.match(progress.at(-1).message, /원본/);
});
