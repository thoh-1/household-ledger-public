# 가계부 PWA 작업 규칙

순수 HTML/CSS/JS(빌드 도구 없음), `index.html` 한 파일에 화면·스타일·스크립트가 다 있다. GitHub Pages로 배포하고 `main`을 항상 최신으로 둔다.

## 지켜야 할 것
- 코드에 토큰이나 개인 정보를 넣지 않는다. 토큰은 설정에서 입력해 localStorage에만 둔다.
- 사진·영수증 원문은 기기 밖으로 보내지 않는다. CSP `connect-src`는 'self'와 api.github.com만.
- 기존 localStorage 키, data.json 형식, 동기화 로직은 요청 없이 바꾸지 않는다.
- 서비스워커는 api.github.com을 건드리지 않는다.

## 디자인 규칙 (Apple Human Interface Guidelines)
참고: https://developer.apple.com/design/human-interface-guidelines
새로 만들거나 바꾸는 화면은 모두 아래를 지키고, 기존 화면과 스타일을 맞춘다.

- 레이아웃: 중요한 정보를 위쪽에. 관련 항목은 둥근 카드(inset grouped 목록)로 묶고 좌우 여백 16px, 카드 모서리 12px. 안전 영역 `env(safe-area-inset-*)` 준수.
- 글꼴: `-apple-system`. 제목·본문·보조 글씨 크기는 iOS 텍스트 스타일(Large Title, Headline, Body, Footnote)에 맞추고 rem 단위로.
- 색: iOS 시스템 색 계열, 배경·카드·구분선·보조 글씨는 라이트/다크 각각의 값. 포인트 색은 하나. 수입은 초록, 지출은 빨강.
- 컨트롤: 터치 영역 44px 이상. 주요 버튼은 화면당 하나만 눈에 띄게. 삭제 같은 위험한 동작은 빨간 글씨 + 확인.
- 화면 구성: 새 작업(영수증 확인 등)은 아래에서 올라오는 시트로 열고 위쪽에 "취소"와 "완료". 하단 탭 바는 반투명 블러.
- 아이콘: SF Symbols 느낌의 단순한 선 SVG를 직접 그려 쓴다(`I`, `ICONS`). 이모지·글자 기호(✕ 등)는 쓰지 않는다. 예외: 아이콘이 없는 카테고리·결제 방식에 사용자가 직접 고른 이모티콘(`emoji` 필드)은 그대로 보여 준다.
- 상태: 불러오는 중, 비어 있음, 오류 화면을 모두 만들고 안내 문구는 짧고 친절한 한국어로.
- 접근성: 글자·배경 명암 대비 4.5:1 이상(라이트/다크 모두), 아이콘 버튼에 `aria-label`, `prefers-reduced-motion`이면 애니메이션 줄이기.
- 넓은 화면(820px 이상): 하단 탭 대신 왼쪽 사이드바. 중요한 버튼을 창 아래쪽에 두지 않는다.
- 확인: 390px 라이트/다크와 1100px 폭에서 스크린샷으로 확인하고, 대비는 코드로 검사한다.
