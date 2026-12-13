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

JDK 21과 Android SDK(API 36)가 필요합니다. Gradle은 wrapper(`./gradlew`, 9.9.1)가 내려받습니다.

```bash
cd apps/sample-android
./gradlew :core:test :core:jacocoTestReport   # 단위 + 커버리지
./gradlew :core:pitest                        # mutation
./gradlew :app:assembleDebug                  # APK
maestro test --format junit --output build/maestro/report.xml .maestro/   # 에뮬레이터 실행 중일 때
```

루트에서 프레임워크 경로로 실행하려면 `npm run qa -- run unit --platform android` 처럼 `--platform`을 붙입니다.

## Gradle Wrapper

`gradlew`·`gradle/wrapper/*`는 `bootstrap-lockfile.yml`이 만든 것입니다. wrapper가 없는 `apps/*` Gradle 프로젝트를 찾아,
빈 빌드에서 `gradle wrapper --gradle-version 9.9.1`을 실행해 커밋합니다(이 저장소의 작업 환경은 jar를 내려받을 수 없음).
CI는 `gradle/actions/wrapper-validation`으로 `gradle-wrapper.jar`가 공식 Gradle 배포본인지 검사합니다.
버전 업그레이드는 다른 의존성처럼 Renovate PR(`./gradlew wrapper --gradle-version …`)로 합니다.

## CI

- PR: `ci.yml`의 `android` 잡이 `qa run --platform android`가 고른 것만 실행합니다. 에뮬레이터 E2E는 이 폴더가 영향받을 때만.
- 매일 밤: `nightly.yml`의 `android` 잡이 단위·PIT·Maestro E2E를 전부 실행합니다.
- 에뮬레이터 단계(APK 빌드 → KVM → Maestro 설치 → 에뮬레이터 실행)는 두 워크플로가 `.github/actions/android-e2e`를 함께 씁니다.

## 범위 밖 (의도적)

- `:app`의 Kotlin은 JaCoCo 대상이 아닙니다(UI는 Maestro로 검증). 그래서 G5 diff coverage에서 `MainActivity.kt` 변경 라인은 측정 대상에서 빠집니다.
- 모듈 단위 선택(`docs/multiplatform.md` §4.3): `:core` 변경 → `:core` 단위·PIT + `:app` E2E, `:core` 테스트만 변경 → `:core`만,
  `:app`만 변경 → E2E만, Gradle 설정·`.maestro/` 변경 → 전체. `.maestro/` 흐름만 바뀌어도 단위 테스트까지 도는 것은 의도된 보수적 동작입니다.
