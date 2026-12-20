# /ocr — 영수증 글자 인식 (기기 안에서만)

PaddleOCR **PP-OCRv5** 모델을 **onnxruntime-web**(wasm, 스레드 1개)로 브라우저의 Web Worker 안에서 돌립니다.
사진은 기기 밖으로 나가지 않으며, 모든 파일은 이 폴더(같은 주소)에서만 받습니다. CDN은 쓰지 않습니다.

- 처음 쓸 때 한 번만 받습니다(약 33MB). 서비스워커가 `ledger-ocr-v2` 캐시에 넣어 두고, 이후에는 오프라인에서도 씁니다.
- WebGPU는 쓰지 않습니다. GitHub Pages는 COOP/COEP 헤더를 켤 수 없어서, 멀티스레드 없이 SIMD wasm 하나로 돌립니다.
- 빌드 도구는 없습니다. `index.html`이 `ocr/ocr-worker.js`를 Worker로 띄우고, 워커는 `importScripts`로 `ort.wasm.min.js`를 읽습니다.

| 파일 | 크기(바이트) | 내용 | 출처 |
|---|---:|---|---|
| `ocr-worker.js` | 12,418 | 인식 워커 (검출 후처리·글자 펴기·CTC 디코딩). 이 앱용으로 직접 작성 | 이 저장소 |
| `ort.wasm.min.js` | 53,796 | onnxruntime-web 1.31.1, wasm 전용 번들 | npm `onnxruntime-web@1.31.1` `dist/ort.wasm.min.js` (MIT) |
| `ort-wasm-simd-threaded.mjs` | 24,738 | onnxruntime wasm 로더 | npm `onnxruntime-web@1.31.1` `dist/` (MIT) |
| `ort-wasm-simd-threaded.wasm` | 14,848,852 | onnxruntime wasm 본체 (스레드 1개로 사용) | npm `onnxruntime-web@1.31.1` `dist/` (MIT) |
| `PP-OCRv5_mobile_det.onnx` | 4,826,518 | 글자 영역 검출 **PP-OCRv5_mobile_det** | npm `@sanduc/ocr-models@1.5.7` `assets/PP-OCRv5_mobile_det_infer.onnx` (PaddleOCR 공식 모델의 ONNX 변환, Apache-2.0) |
| `korean_PP-OCRv5_mobile_rec.onnx` | 13,488,748 | 한국어 글자 인식 **korean_PP-OCRv5_mobile_rec** (한글·영문·숫자) | npm `@deepailab/ocr-recognizer-ko@3.10.0` — RapidOCR v3.10.0 `onnx/PP-OCRv5/rec/korean_PP-OCRv5_rec_mobile.onnx` 원본 그대로 (Apache-2.0) |
| `korean_dict.txt` | 47,451 | 인식 모델의 글자 사전 11,945자 (`ppocrv5_korean_dict`) | 위 인식 모델 안의 `character` 메타데이터와 같은 내용. npm `@rustors/model-ppocrv5-korean@0.3.2` `models/dict.txt`와 동일 |
| `LICENSE-PaddleOCR.txt` | 11,358 | Apache License 2.0 (PaddleOCR 모델) | 위 npm 패키지 |
| `README.md` | — | 이 문서 | |

합계 약 33.3MB. 가장 큰 파일도 15MB 미만이라 GitHub 웹 업로드 한도(25MB) 안입니다.

## SHA-256

```
1eb7b4f7ab657ebd1c66d5f79bca7497f29768a2e3c15e52daecbba1a8e4a039  PP-OCRv5_mobile_det.onnx
cd6e2ea50f6943ca7271eb8c56a877a5a90720b7047fe9c41a2e541a25773c9b  korean_PP-OCRv5_mobile_rec.onnx
a88071c68c01707489baa79ebe0405b7beb5cca229f4fc94cc3ef992328802d7  korean_dict.txt
b8a78c408c40da65fdc8ba0846f7b2948e92a4c6d6b23cc8e4165e428ad95443  ort.wasm.min.js
30ed0b5cd1182ede931fea448afb567d4dc705ec957af09f108a2be5f770dac3  ort-wasm-simd-threaded.mjs
4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d  ort-wasm-simd-threaded.wasm
```

검출 모델은 다른 경로로 배포된 같은 모델(npm `pdfmarkdown-ppocrv5-models@1.0.0`의 `PP-OCRv5_mobile_det_infer.ort`)과 같은 입력에서 출력 차이가 2×10⁻⁵ 이하임을 확인했습니다.

## 다시 받는 방법

```sh
npm pack onnxruntime-web@1.31.1 @sanduc/ocr-models@1.5.7 @deepailab/ocr-recognizer-ko@3.10.0 @rustors/model-ppocrv5-korean@0.3.2
# onnxruntime-web: package/dist/ort.wasm.min.js, ort-wasm-simd-threaded.mjs, ort-wasm-simd-threaded.wasm
# @sanduc/ocr-models: package/assets/PP-OCRv5_mobile_det_infer.onnx → PP-OCRv5_mobile_det.onnx
# @deepailab/ocr-recognizer-ko: package/korean_PP-OCRv5_rec_mobile.onnx → korean_PP-OCRv5_mobile_rec.onnx
# @rustors/model-ppocrv5-korean: package/models/dict.txt → korean_dict.txt
```

원본 배포처: PaddleOCR (https://github.com/PaddlePaddle/PaddleOCR), RapidOCR (https://github.com/RapidAI/RapidOCR),
ONNX Runtime (https://github.com/microsoft/onnxruntime).

## 처리 순서 (ocr-worker.js)

1. 앱이 사진을 빨간 채널 흑백으로 바꿔 보냄 (분홍·빨간 펜 자국 제거, 긴 변 1600~3200px — 작은 글씨는 줄이지 않음)
2. 검출: 긴 변 1600px(32의 배수)로 줄여 PP-OCRv5_mobile_det 실행 → 확률 0.3 이상 덩어리 → 가장 작은 회전 사각형 → 1.5배 넓히기 (점수 0.6 미만 버림)
3. 인식: 상자를 원본 해상도에서 높이 48px로 펴서 6개씩 korean_PP-OCRv5_mobile_rec 실행 → CTC 디코딩
4. 글자·상자·신뢰도만 돌려주고 픽셀은 버림. 줄 묶기(y로 묶고 x로 정렬)와 품목 해석은 `index.html`에서 합니다.
