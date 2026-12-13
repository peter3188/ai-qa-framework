# sample-android

프레임워크 검증용 Android 샘플 앱(SUT)입니다. 실제 서비스 기능이 아니며, 웹 샘플(`apps/sample-app`)과 같은
**REQ-001 수량 규칙**을 구현해 한 요구사항이 플랫폼별로 어떻게 검증되는지 보여 줍니다 (`docs/multiplatform.md` §6).

| 모듈 | 내용 | 테스트 · 리포트 |
|---|---|---|
| `:core` | 순수 Kotlin/JVM. `validateQuantity`, `CartLine` | JUnit 5 → `core/build/test-results/test/*.xml`, JaCoCo XML, PIT `mutations.xml` |
| `:app` | 화면 1개(플랫폼 View, AndroidX 없음). 규칙은 `:core` 호출만 | Maestro 흐름 `.maestro/*.yaml` → `build/maestro/report.xml` |

리포트 위치와 실행 명령은 루트 `qa.config.ts`의 `projects`에 선언되어 있고, `qa trace`·`qa gate`·대시보드가 자동으로 읽습니다.

## 추적성 표기

- JUnit: JVM 메서드 이름에 `[`·`:`를 쓸 수 없어 대체 표기 `REQ_001_AC1_…`을 씁니다.
- Maestro: 흐름 `name`에 `[REQ-001:AC1]`, `tags`에 `REQ-001:AC1`.

## 로컬 실행

JDK 21, Gradle 9.6 이상, Android SDK(API 36)가 필요합니다.

```bash
cd apps/sample-android
gradle :core:test :core:jacocoTestReport   # 단위 + 커버리지
gradle :core:pitest                        # mutation
gradle :app:assembleDebug                  # APK
maestro test --format junit --output build/maestro/report.xml .maestro/   # 에뮬레이터 실행 중일 때
```

루트에서 프레임워크 경로로 실행하려면 `npm run qa -- run unit --platform android` 처럼 `--platform`을 붙입니다.

## Gradle Wrapper

아직 `gradlew`가 없습니다. 이 저장소의 작업 환경에서 wrapper jar를 받을 수 없어, CI는
`gradle/actions/setup-gradle`로 Gradle(`ci.yml`의 `GRADLE_VERSION`)을 설치합니다. wrapper 추가는 후속 PR입니다.

## 범위 밖 (의도적)

- `:app`의 Kotlin은 JaCoCo 대상이 아닙니다(UI는 Maestro로 검증). 그래서 G5 diff coverage에서 `MainActivity.kt` 변경 라인은 측정 대상에서 빠집니다.
- 모듈 단위 변경 영향 분석(`settings.gradle.kts`의 `include` 해석)은 Phase 11b입니다. 지금은 이 폴더 안의 변경이 있으면 프로젝트 전체를 실행합니다.
