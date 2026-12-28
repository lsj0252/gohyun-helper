# PDF.js 3.11.174 (legacy build)

- 출처: npm `pdfjs-dist@3.11.174` 의 `legacy/build/pdf.min.js`, `legacy/build/pdf.worker.min.js` (수정 없음)
- 라이선스: Apache-2.0 (`LICENSE`)
- 쓰는 곳: `cert.html` — 이수증 PDF의 글자를 **브라우저 안에서** 읽어요 (파일 내용이 다른 서버로 가지 않음)
- 외부 CDN이 막히거나 바뀌어도 동작하도록 저장소에 그대로 넣어 두었어요.
- ⚠️ 보안: 3.x 버전은 `isEvalSupported: false` 로 열어야 해요 (js/cert.js에서 그렇게 씀, CVE-2024-4367 대응).
