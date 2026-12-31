# 수학, 전자공학 그리고 일상 — GitHub Pages 블로그

주소: <https://donghyeoni677.github.io>
저장소: <https://github.com/donghyeoni677/donghyeoni677.github.io>

수학, 전자공학 그리고 일상 — 수학 문제 풀이와 전공 공부, 일상 기록을 남기는 개인 블로그입니다.
Jekyll(GitHub Pages 네이티브) + KaTeX(CDN) 구조라서 Node/npm 같은 빌드 도구 없이
글을 올리면 GitHub Pages가 알아서 사이트를 만들어 줍니다.

---

## 1. 오프라인에서 글 쓰기 (Obsidian)

### 최초 1회 준비

1. 컴퓨터에 [Git](https://git-scm.com/)과 [Obsidian](https://obsidian.md/)을 설치합니다.
2. 저장소를 내려받습니다. (처음 한 번만)

   ```bash
   git clone https://github.com/donghyeoni677/donghyeoni677.github.io.git
   ```

   또는 GitHub 저장소 페이지에서 초록색 **Code → Download ZIP**을 눌러 압축을 풀어도 됩니다.
   (나중에 올리려면 Git이 편하니 `git clone`을 권장합니다.)

3. Obsidian을 열고 **Open folder as vault**를 눌러 내려받은 `donghyeoni677.github.io` 폴더를 선택합니다.

### 새 글 쓰기

1. Obsidian 왼쪽 파일 목록에서 `_posts` 폴더를 엽니다.
2. 새 노트를 만들고 파일 이름을 **`YYYY-MM-DD-영문-슬러그.md`** 형식으로 정합니다.
   예: `2027-01-05-integral-note.md`
3. 아래 템플릿을 그대로 붙여 넣고 내용을 채웁니다.
   (이 저장소의 `_templates/new-post.md`에 같은 템플릿이 들어 있습니다.
   Obsidian 설정 → 코어 플러그인 → **템플릿**에서 템플릿 폴더를 `_templates`로 지정하면
   새 글에서 `Ctrl/Cmd + P` → "Insert template"로 불러올 수 있습니다.)

### 새 글 템플릿

```markdown
---
layout: post
title: "글 제목"
date: 2027-01-05 09:00:00 +0900
category: "수학 정리"
description: "글 목록 카드에 보여 줄 한두 문장 요약."
tags: [미적분, 정적분]
---

첫 문단에 글의 요약을 적습니다.

## 소제목

본문을 씁니다. 인라인 수식은 $e^{i\pi}+1=0$ 처럼 달러 기호 두 개 사이에 넣습니다.

$$
\int_0^\pi \sin x \, dx = 2
$$

블록 수식은 줄을 새로 열어 `$$`로 시작해서 `$$`로 닫습니다.
```

### frontmatter 항목 설명

| 항목 | 설명 |
|---|---|
| `layout` | 항상 `post` |
| `title` | 글 제목 (큰따옴표로 감싸기) |
| `date` | 게시 시간. `YYYY-MM-DD HH:MM:SS +0900` (한국 시간) |
| `category` | 아래 네 가지 중 하나: `수학 정리` · `복학·수강신청` · `물리·전공` · `일상` |
| `description` | 목록 카드에 보여 줄 한두 문장 요약 (수식기호 없이 평문으로) |
| `tags` | 선택 사항. 글 아래에 `#태그`로 표시됩니다 |

> 카테고리 이름은 정확히 위 네 가지 중 하나를 써야 홈 화면 필터와 색 배지가 제대로 붙습니다.

### 수식 쓰기 규칙 (중요)

- **블록 수식**은 `$$`만 따로 한 줄에 두고, 안에 LaTeX를 자유롭게 씁니다.
  적분, 분수, 행렬, 시그마, `\,`, `\\`, `\{ \}` 모두 그대로 잘 렌더링됩니다.
  ```latex
  $$
  A = \begin{pmatrix} a & b \\ c & d \end{pmatrix}
  $$
  ```
- **인라인 수식**은 `$...$`로 씁니다. 대부분 그대로 잘 되지만, `$...$` 안에서
  역슬래시가 **문장부호** 앞에 오는 몇몇 조합은 Jekyll의 마크다운 변환기(kramdown)가
  백슬래시를 먹어 버립니다. 아래 표만 기억하면 됩니다.

  | 인라인에서 피하기 | 대신 |
  |---|---|
  | `\{` `\}` | `\lbrace` `\rbrace` |
  | `\(` `\)` `\[` `\]` | 괄호는 그냥 `(` `)`, 또는 `\left(` `\right)` |
  | `\\` (줄바꿈) | 인라인에서는 쓰지 말고 블록 수식으로 |
  | `\_` | `_` 그대로 |
  | `\!` `\:` `\~` `\#` `\$` `\=` `\-` | 되도록 쓰지 않기 |

  간격을 넣는 `\,` `\;` 와 `\&` `\%` 는 인라인에서도 그대로 잘 됩니다.

  **가장 안전한 방법**: 문장 중간에 수식을 넣을 때도 `$$...$$`를 쓰면 됩니다.
  한 줄 안에 `$$x$$` 처럼 넣어도 인라인 수식으로 렌더링되고, 이 경우 kramdown이
  내용을 전혀 건드리지 않아 어떤 LaTeX 명령이든 안전합니다.
  예: `$\int_0^\pi \sin x dx = 2$` 또는 `$$\{1, 2\}$$`
- Obsidian 미리보기에서도 같은 `$...$`, `$$...$$` 문법을 그대로 씁니다.
  Obsidian에서 잘 보였다고 해서 사이트에서 100% 똑같이 보이는 건 아니므로,
  글을 올린 뒤 사이트에서 한 번 확인하는 습관을 들이면 좋습니다.

### 이미지 넣기

1. 이미지는 `assets/images/` 폴더에 넣습니다.
   (Obsidian 설정 → Files and links → Default location for new attachments를
   `assets/images`로 지정해 두면 편합니다.)
2. 본문에 `![설명](/assets/images/파일이름.png)` 형식으로 적습니다.
3. Obsidian이 `![[파일이름.png]]` 같은 위키링크를 넣어 줬다면, 위의 일반 마크다운 링크로 바꿔 주세요.
   (GitHub Pages는 위키링크를 해석하지 않습니다.)

### 글에 노래 넣기 (유튜브 · 스포티파이)

유튜브나 스포티파이 링크를 **한 줄에 단독으로** 붙여 넣으면 자동으로 플레이어가 됩니다.
(문장 중간에 섞은 링크는 그냥 일반 링크로 남습니다.)

```markdown
https://www.youtube.com/watch?v=dQw4w9WgXcQ
https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT
```

---

## 2. 인터넷 연결됐을 때 글 올리기 (게시)

Obsidian에서 저장한 뒤, 터미널(또는 Git Bash·VS Code 터미널)에서 저장소 폴더로 이동해 세 줄만 입력합니다.

```bash
git add .
git commit -m "새 글"
git push
```

- 인터넷이 없을 때는 `git add`·`git commit`까지만 해 두고, 연결되면 `git push`만 하면 됩니다.
- 푸시하고 **1~2분 정도** 기다리면 <https://donghyeoni677.github.io> 에 자동으로 올라갑니다.
- 반영됐는지 확인: GitHub 저장소의 **Actions** 탭에서 `pages-build-deployment` 작업이 초록색 체크로 끝났는지 봅니다.
- 안 올라갔을 때는 Actions 탭의 빨간 불을 눌러 로그를 확인하거나, 커밋 메시지를 다시 확인해 보세요.

> GitHub 페이지에 로그인이 안 되어 있으면 `git push` 때 GitHub 사용자 이름과 비밀번호 대신
> **Personal Access Token**을 요구할 수 있습니다. 그럴 땐 GitHub 홈페이지에서
> Settings → Developer settings → Fine-grained tokens에서 이 저장소의 Contents 쓰기 권한만 가진
> 토큰을 만들어 비밀번호 자리에 넣으면 됩니다. (또는 GitHub Desktop 앱으로 푸시해도 간단합니다.)

---

## 3. 폴더 구조

```
donghyeoni677.github.io/
├── _config.yml              # 사이트 설정 (제목, 카테고리, 수식 엔진 등)
├── _layouts/
│   ├── default.html         # 공통 뼈대 (헤더·푸터·KaTeX CDN 로드)
│   ├── post.html            # 글 페이지 레이아웃
│   └── page.html            # 소개·404 페이지 레이아웃
├── _posts/                  # ★ 글은 여기에만 씁니다
│   ├── 2026-12-31-welcome-math-test.md
│   └── 2026-12-31-symmetry-integral-trick.md
├── _templates/
│   └── new-post.md          # Obsidian용 새 글 템플릿
├── assets/
│   ├── css/style.css        # 메인 스타일 (라이트/다크모드, 반응형)
│   ├── css/syntax.css       # 코드 구문 강조 색
│   ├── js/main.js           # 테마 토글, 카테고리 필터, KaTeX 렌더링
│   └── images/              # 글에 넣는 이미지
├── index.html               # 홈 (카드 목록 + 카테고리 필터)
├── about.md                 # 소개 페이지 (/about/)
├── 404.html                 # 없는 주소 안내 페이지
├── .gitignore
└── README.md                # 이 안내 문서 (사이트에는 포함되지 않음)
```

## 4. 자주 하는 수정

- **사이트 제목·소개 문구 바꾸기**: `_config.yml`의 `title`, `tagline`, `description`
- **카테고리 추가/순서 변경**: `_config.yml`의 `blog_categories` 목록 수정
- **카테고리 색 바꾸기**: `assets/css/style.css`의 `--c-math`, `--c-reg`, `--c-phy`, `--c-life` 값
- **글을 지우고 싶을 때**: `_posts/`에서 해당 `.md` 파일을 삭제하고 `git add . && git commit -m "글 삭제" && git push`
- **초안으로만 두고 싶을 때**: frontmatter에 `published: false` 한 줄 추가 (사이트에 올라가지 않음)

## 5. 개인정보 주의

이 저장소는 **공개 저장소**입니다. 아래 정보는 절대 글에 쓰지 마세요.

- 전화번호, 생년월일, 집·자취방 주소, 이메일 주소
- 소속 부대명, 상세 복무 이력
- 수험번호, 성적표, 불합격 기록 등 개인 신상 정보

공개 소개 문구는 "수학, 전자공학 그리고 일상" 수준으로만 유지합니다.
