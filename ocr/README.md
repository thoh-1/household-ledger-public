# /ocr — 영수증 인식 엔진 (기기 안에서만 동작)

영수증 사진은 서버나 외부 API로 보내지 않습니다. 인식에 쓰는 파일은 전부 이 폴더에 있고, 앱과 같은 주소에서 불러옵니다.
CDN은 쓰지 않습니다. (앱의 Content-Security-Policy도 `api.github.com` 외의 외부 연결을 막습니다.)

## 파일 목록

| 파일 | 크기 | 출처 |
|---|---|---|
| `tesseract.min.js` | 63 KB | npm `tesseract.js@7.0.0` → `dist/tesseract.min.js` |
| `worker.min.js` | 111 KB | npm `tesseract.js@7.0.0` → `dist/worker.min.js` |
| `core/tesseract-core-simd-lstm.wasm.js` | 3.9 MB | npm `tesseract.js-core@7.0.0` (SIMD 지원 기기용) |
| `core/tesseract-core-lstm.wasm.js` | 3.9 MB | npm `tesseract.js-core@7.0.0` (SIMD 미지원 기기용) |
| `lang/kor.traineddata` | 12.5 MB | `tesseract-ocr/tessdata_best` (한국어) |
| `lang/eng.traineddata` | 15.4 MB | `tesseract-ocr/tessdata_best` (영어·숫자) |
| `LICENSE*`, `*/LICENSE*` | | 각 프로젝트 라이선스 (Apache-2.0) |

core는 wasm이 안에 들어 있는 `*.wasm.js` 형태라 `.wasm` 파일이 따로 필요 없습니다.
앱은 기기가 SIMD를 지원하는지 보고 두 core 중 하나만 불러옵니다. (core 7.0.0의 `relaxedsimd` 빌드는 일부 환경에서 `DotProductSSE` 함수가 없어 멈추므로 쓰지 않습니다.)

## 받는 방법 (저장소 루트에서)

```bash
mkdir -p ocr/core ocr/lang
D=$(mktemp -d)
(cd "$D" && npm pack tesseract.js@7.0.0 tesseract.js-core@7.0.0 && mkdir a b \
  && tar xzf tesseract.js-7.0.0.tgz -C a && tar xzf tesseract.js-core-7.0.0.tgz -C b)
cp $D/a/package/dist/{tesseract.min.js,worker.min.js,tesseract.min.js.LICENSE.txt} ocr/
cp $D/a/package/LICENSE.md ocr/LICENSE-tesseract.js.md
cp $D/b/package/{tesseract-core-lstm.wasm.js,tesseract-core-simd-lstm.wasm.js,LICENSE} ocr/core/
for l in kor eng; do
  curl -L -o ocr/lang/$l.traineddata https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/$l.traineddata
done
curl -L -o ocr/lang/LICENSE-tessdata_best.txt https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/LICENSE
```

받은 파일 검증용 SHA-256:

```
8280aed0782fe27257a68ea10fe7ef324ca0f8d85bd2fd145d1c2b560bcb66ba  lang/eng.traineddata
f888d4038348a0c3d25151e7f452bda0d74ca275b18cab146798bcbb94084fff  lang/kor.traineddata
000c27d9cd0def655f77b36c72a389c0ab13793aa31cb4d7aab56d09c0afbc7e  tesseract.min.js
576b7df7e3393e137e51849357c9adb53fe7ac1bb69bfa06cf3d61520f182c6d  worker.min.js
eef5f8b2f8e20e150680b20adaec4a60babafee3adbe8a94583c81fee46e8680  core/tesseract-core-lstm.wasm.js
c58b46a4c796c0b8afccf77591d5b875b6896b45d402bbce8caa6f5362447b38  core/tesseract-core-simd-lstm.wasm.js
```

## 오프라인 캐시

`sw.js`가 `/ocr/` 아래 파일을 **캐시 우선**으로 `ledger-ocr-v1` 캐시에 저장합니다. 처음 영수증 촬영 안내 화면을 열 때 미리 받아 두므로 이후에는 오프라인에서도 인식됩니다.
이 폴더의 파일을 바꾸면 `sw.js`의 `OCR_CACHE` 이름(예: `ledger-ocr-v2`)을 올려야 기기에 새 파일이 반영됩니다.
