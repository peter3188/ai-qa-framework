# sample-react-native

프레임워크 검증용 React Native(Expo SDK 58) 샘플 앱(SUT)입니다. 웹·Android·iOS·Electron 샘플과 같은 **REQ-001 수량 규칙**을 구현합니다 (`docs/multiplatform.md` §7).

| 대상 | 도구 | 리포트 |
|---|---|---|
| 규칙 `src/quantity.ts` | Vitest `[REQ-001:ACn]` | `build/junit.xml`, `build/lcov/lcov.info` |
| 규칙 | Stryker (vitest-runner) | `build/stryker/mutation.json` |
| 화면 `App.tsx` | Maestro `.maestro/*.yaml` (Android 에뮬레이터) | `build/maestro/report.xml` |

npm workspace가 아닌 **선언 프로젝트**입니다(자체 lockfile, 루트 `qa.config.ts` `projects`). 실행은 루트에서 `npm run qa -- run <unit|e2e|mutation> --platform react-native`.

## 로컬 실행

```bash
cd apps/sample-react-native
npm ci
npm run typecheck && npm run test:unit
npm run test:mutation
./scripts/build-android.sh            # expo prebuild + assembleRelease (JDK 17, Android SDK)
adb install -r android/app/build/outputs/apk/release/app-release.apk
maestro test .maestro/                # 에뮬레이터 실행 중일 때
```

`android/`는 `expo prebuild`가 만드는 생성물이라 커밋하지 않습니다. 화면 코드(`App.tsx`)는 커버리지 대상이 아니고 Maestro가 검증합니다.
