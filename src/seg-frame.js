import { FilesetResolver, ImageSegmenter, HandLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

let segmenter = null;
let handLandmarker = null;
let initPromise = null;

async function ensureModels() {
  if (segmenter && handLandmarker) return { segmenter, handLandmarker };
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const wasmUrl = chrome.runtime.getURL('vendor/mediapipe/wasm');
    const segModelUrl = chrome.runtime.getURL('models/selfie_segmenter.tflite');
    const handModelUrl = chrome.runtime.getURL('models/hand_landmarker.task');

    const vision = await FilesetResolver.forVisionTasks(wasmUrl);

    const createSeg = async (delegate) =>
      ImageSegmenter.createFromOptions(vision, {
        baseOptions: { modelAssetPath: segModelUrl, delegate },
        runningMode: 'IMAGE',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });

    const createHand = async (delegate) =>
      HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: handModelUrl, delegate },
        runningMode: 'IMAGE',
        numHands: 2,
        minHandDetectionConfidence: 0.45,
        minHandPresenceConfidence: 0.45,
        minTrackingConfidence: 0.45,
      });

    try {
      [segmenter, handLandmarker] = await Promise.all([createSeg('GPU'), createHand('GPU')]);
    } catch (_) {
      [segmenter, handLandmarker] = await Promise.all([createSeg('CPU'), createHand('CPU')]);
    }
    return { segmenter, handLandmarker };
  })();

  return initPromise;
}

function extractHands(handResult) {
  const hands = [];
  const list = handResult && handResult.landmarks ? handResult.landmarks : [];
  for (let h = 0; h < list.length; h++) {
    const lm = list[h];
    if (!lm || lm.length < 13) continue;
    const wrist = lm[0];
    const thumbTip = lm[4];
    const midMcp = lm[9];
    const midTip = lm[12];
    const palmSize = Math.max(0.03, Math.hypot(midMcp.x - wrist.x, midMcp.y - wrist.y));
    const pinchDist = Math.hypot(thumbTip.x - midTip.x, thumbTip.y - midTip.y) / palmSize;
    const indexTip = lm[8];
    const indexSpread = Math.hypot(indexTip.x - wrist.x, indexTip.y - wrist.y) / palmSize;
    hands.push({
      pinchDist,
      palmX: (wrist.x + midMcp.x) * 0.5,
      palmY: (wrist.y + midMcp.y) * 0.5,
      indexX: indexTip.x,
      indexY: indexTip.y,
      isOpen: indexSpread > 1.45 && pinchDist > 0.7,
    });
  }
  return hands;
}

window.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'INIT_PORT' || !event.ports || !event.ports[0]) {
    return;
  }
  const port = event.ports[0];

  ensureModels()
    .then(() => {
      port.postMessage({ type: 'SEG_READY', hasHands: true });
    })
    .catch((err) => {
      port.postMessage({ type: 'SEG_ERROR', error: String(err) });
    });

  port.onmessage = async (msgEv) => {
    const msg = msgEv.data;
    if (!msg || msg.type !== 'SEGMENT' || !msg.bitmap) return;

    const bitmap = msg.bitmap;
    try {
      const { segmenter: seg, handLandmarker: hand } = await ensureModels();
      const segRes = seg.segment(bitmap);
      const handRes = hand ? hand.detect(bitmap) : null;
      const hands = extractHands(handRes);

      const maskObj = segRes.confidenceMasks && segRes.confidenceMasks[0];
      if (maskObj) {
        const raw = maskObj.getAsFloat32Array();
        const copy = new Float32Array(raw.length);
        copy.set(raw);
        const w = maskObj.width;
        const h = maskObj.height;
        segRes.close();
        bitmap.close();
        port.postMessage(
          { type: 'MASK', id: msg.id, width: w, height: h, hands, data: copy.buffer },
          [copy.buffer]
        );
      } else {
        segRes.close();
        bitmap.close();
        port.postMessage({ type: 'MASK_EMPTY', id: msg.id, hands });
      }
    } catch (err) {
      try { bitmap.close(); } catch (_) {}
      port.postMessage({ type: 'SEG_ERROR', id: msg.id, error: String(err) });
    }
  };
});
