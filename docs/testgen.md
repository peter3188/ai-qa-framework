# AI 테스트 생성 (로컬 LLM)

요구사항(REQ)을 읽고 **테스트 설계표 → 테스트 코드**를 만든 뒤, 타입 검사·실행·mutation 검증을 모두 통과한 테스트만 남깁니다.
모델은 내 컴퓨터(또는 CI 러너)에서 직접 돌리므로 별도 서버나 유료 API가 필요 없습니다.

## 1. 내 컴퓨터에서 실행

```bash
# 1) Ollama 설치: https://ollama.com/download (macOS / Windows / Linux)
# 2) 모델 받기 (기본값)
ollama pull qwen2.5-coder:7b
# 3) 생성
npm run qa -- testgen --req REQ-001
```

결과:

| 파일 | 내용 |
|---|---|
| `test-design/REQ-001.md` | 테스트 설계표 (AC · 기법 · 입력 · 기대 결과) — 항상 남음 |
| `<워크스페이스>/test/generated/REQ-001.test.ts` | 검증을 통과한 경우에만 남음 |
| `reports/testgen/REQ-001.json` | 시도별 단계·실패 원인·mutation 결과 |

검증을 통과한 테스트는 브랜치에 커밋해 PR로 올리고, PR에 `ai-generated` 라벨을 붙여 **사람이 리뷰한 뒤** merge합니다.

## 2. 모델 고르기

| 메모리 | 예시 모델 | 비고 |
|---|---|---|
| 8 GB 이상 | `qwen2.5-coder:7b` (기본) | 가장 가벼움, CPU에서도 동작 |
| 16 GB 이상 | `gpt-oss:20b` | 품질 ↑ |
| 24 GB 이상(GPU) | `qwen3-coder:30b` | 품질 ↑↑ |

```bash
npm run qa -- testgen --req REQ-001 --model gpt-oss:20b
```

기본값은 `qa.config.ts`의 `testgen`에서 바꿉니다(모델, 주소, 컨텍스트 길이, 재시도 횟수, 타임아웃).

## 3. 다른 로컬 런타임

LM Studio, llama.cpp server, vLLM처럼 OpenAI 호환 API를 여는 도구도 됩니다.

```bash
npm run qa -- testgen --req REQ-001 --provider openai-compatible --base-url http://localhost:1234 --model <모델명>
```

키가 필요한 런타임은 환경 변수 `QA_LLM_API_KEY`에 넣습니다.

## 4. GitHub Actions에서 실행 (내 컴퓨터 없이)

Actions → **ai-testgen** → Run workflow → 요구사항 ID 입력. 러너 안에 Ollama를 설치해 같은 명령을 실행하고,
채택되면 `ai/testgen/...` 브랜치를 push한 뒤 Job Summary에 **PR 열기** 링크를 남깁니다.
러너는 GPU가 없어 7B 모델 기준 수 분~수십 분 걸립니다.

## 5. 동작 방식

1. **설계**: 요구사항·관련 소스(REQ `components`)를 주고 AC마다 케이스를 설계(JSON 스키마로 출력 강제)
2. **코드**: 설계표 + 정확한 import 경로 + 기존 테스트(스타일 예시)로 테스트 파일 생성
3. **검증**: `npm run typecheck` → `vitest run <생성 파일>` → **생성 테스트만으로** Stryker 실행해 mutant를 1개 이상 죽여야 채택
4. **수정**: 실패하면 오류 출력을 모델에 돌려주고 다시 생성(기본 3회). 기대값을 구현에 맞춰 바꾸는 것은 금지하고,
   구현이 요구사항과 다르다고 판단하면 모델이 `suspectedBug`로 보고하고 멈춥니다.

## 6. 모델 없이 (템플릿)

```bash
npm run qa -- testgen --req REQ-001 --template
```

설계표 틀과 `it.todo` 골격만 만듭니다. 검증은 하지 않으니 직접 채워서 쓰세요.
