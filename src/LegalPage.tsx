import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ChangeEvent,
} from "react";

import {
  supportedLocales,
  translate as t,
  useI18n,
  type SupportedLocale,
} from "./i18n";
import { legalMessages } from "./locales/legal";
// Legal-only styles ship with this page. The prerender step links the same
// stylesheet so the static legal HTML is styled before any script runs.
import "./legal.css";
import {
  currentLegalVersion,
  resolveLegalPage,
  type LegalPageKind,
} from "./legal";

export { currentLegalVersion, resolveLegalPage };
export type { LegalPageKind };
const operatorName = "이동현";
const contactEmail = "molipmain@gmail.com";
const serviceDomain = "https://www.molip.app";
const pluginLegalVersion = "2026-08-02";
const LegalLocaleOverride = createContext<SupportedLocale | null>(null);

function legalTranslate(locale: SupportedLocale, source: string): string {
  if (locale === "ko") return source;
  return legalMessages[locale][source] ?? t(source);
}

function useLegalI18n() {
  const override = useContext(LegalLocaleOverride);
  const i18n = useI18n();
  const locale = override ?? i18n.locale;
  const translate = useMemo(
    () => (source: string) => legalTranslate(locale, source),
    [locale],
  );

  return {
    locale,
    setLocale: i18n.setLocale,
    t: translate,
  };
}

export function getLegalPageMeta(
  kind: LegalPageKind,
  locale: SupportedLocale,
): { title: string; description: string } {
  const translate = (source: string) => legalTranslate(locale, source);
  if (kind === "privacy") {
    return {
      title: translate("개인정보 처리방침 · 몰입"),
      description: translate(
        "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.",
      ),
    };
  }
  if (kind === "terms") {
    return {
      title: translate("서비스 이용약관 · 몰입"),
      description: translate(
        "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.",
      ),
    };
  }
  return {
    title: translate("고객지원 · 몰입"),
    description: translate(
      "몰입 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action의 지원 방법을 안내합니다.",
    ),
  };
}

function LegalHeader({ active }: { active: LegalPageKind }) {
  const { locale, setLocale, t: translate } = useLegalI18n();

  function handleLocaleChange(event: ChangeEvent<HTMLSelectElement>) {
    setLocale(event.target.value as SupportedLocale);
  }

  return (
    <header className="legal-header">
      <a
        className="legal-brand"
        href="/"
        aria-label={translate("몰입 홈으로 이동")}
      >
        <img src="/assets/figma/brand-mark.svg" alt="" />
        <span>{translate("몰입")}</span>
      </a>
      <div className="legal-header-actions">
        <nav aria-label={translate("법적 문서")}>
          <a
            href="/privacy"
            aria-current={active === "privacy" ? "page" : undefined}
          >
            {translate("개인정보 처리방침")}
          </a>
          <a
            href="/terms"
            aria-current={active === "terms" ? "page" : undefined}
          >
            {translate("이용약관")}
          </a>
          <a
            href="/support"
            aria-current={active === "support" ? "page" : undefined}
          >
            {translate("고객지원")}
          </a>
        </nav>
        <label className="legal-language">
          <span>{translate("언어")}</span>
          <select
            value={locale}
            onChange={handleLocaleChange}
            aria-label={translate("문서 언어 선택")}
          >
            {supportedLocales.map((item) => (
              <option
                key={item.value}
                value={item.value}
                lang={item.value}
              >
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </header>
  );
}

function LegalFooter() {
  const { t: translate } = useLegalI18n();
  return (
    <footer className="legal-footer">
      <a
        className="legal-brand"
        href="/"
        aria-label={translate("몰입 홈으로 이동")}
      >
        <img src="/assets/figma/brand-mark.svg" alt="" />
        <span>{translate("몰입")}</span>
      </a>
      <p>{translate("해야 할 일은 선명하게. 집중은 조용하게.")}</p>
    </footer>
  );
}

function DocumentMeta({ version = currentLegalVersion }: { version?: string }) {
  const { t: translate } = useLegalI18n();
  return (
    <dl className="legal-document-meta">
      <div>
        <dt>{translate("최종 수정일")}</dt>
        <dd>
          <time dateTime={version}>{version}</time>
        </dd>
      </div>
      <div>
        <dt>{translate("시행일")}</dt>
        <dd>
          <time dateTime={version}>{version}</time>
        </dd>
      </div>
    </dl>
  );
}

function PrivacyPolicy() {
  const { t: translate } = useLegalI18n();
  return (
    <article className="legal-document" aria-labelledby="privacy-title">
      <header className="legal-document-heading">
        <p>Privacy policy</p>
        <h1 id="privacy-title">{translate("개인정보 처리방침")}</h1>
        <p>
          {translate(
            "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.",
          )}
        </p>
        <DocumentMeta />
      </header>

      <section aria-labelledby="privacy-operator">
        <h2 id="privacy-operator">{translate("1. 개인정보처리자")}</h2>
        <dl className="legal-facts">
          <div>
            <dt>{translate("운영자")}</dt>
            <dd>{operatorName}</dd>
          </div>
          <div>
            <dt>{translate("개인정보 문의")}</dt>
            <dd>
              <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
            </dd>
          </div>
          <div>
            <dt>{translate("서비스 문의")}</dt>
            <dd>
              <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
            </dd>
          </div>
          <div>
            <dt>{translate("공식 서비스")}</dt>
            <dd>
              <a href={serviceDomain}>{serviceDomain}</a>
            </dd>
          </div>
          <div>
            <dt>{translate("운영 국가")}</dt>
            <dd>{translate("대한민국")}</dd>
          </div>
          <div>
            <dt>{translate("사업장 주소")}</dt>
            <dd>
              {translate(
                "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.",
              )}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="privacy-data">
        <h2 id="privacy-data">
          {translate("2. 처리하는 정보와 이용 목적")}
        </h2>
        <div
          className="legal-table-wrap"
          role="region"
          aria-labelledby="privacy-data"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">{translate("구분")}</th>
                <th scope="col">{translate("처리 정보")}</th>
                <th scope="col">{translate("목적")}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{translate("계정")}</td>
                <td>
                  {translate(
                    "Google 계정 식별자, 이메일, 이름·프로필 이미지 등 Google 인증 응답의 기본 프로필 정보, Molip 사용자 식별자, 로그인 제공자, 시간대, 선택한 언어, 동의한 법적 문서 버전과 시각. Google 계정 인증은 가입과 로그인에 필수이며, Molip은 비밀번호를 수집하거나 저장하지 않습니다.",
                  )}
                </td>
                <td>
                  {translate("가입, 인증, 계정 설정과 기기 간 동기화")}
                </td>
              </tr>
              <tr>
                <td>{translate("할 일")}</td>
                <td>
                  {translate(
                    "프로젝트, 제목, 메모, 우선순위, 일정, 시작·종료 시각, 소요 시간, 반복·알림 설정, 완료·삭제 시각. 현재 웹 버전은 알림 설정만 저장하며 알림을 발송하지 않습니다.",
                  )}
                </td>
                <td>
                  {translate("할 일의 저장, 표시, 알림 설정과 동기화")}
                </td>
              </tr>
              <tr>
                <td>{translate("집중 기록")}</td>
                <td>
                  {translate(
                    "타이머 상태, 시작·일시정지·재개·종료 시각, 집중 구간과 누적 시간",
                  )}
                </td>
                <td>
                  {translate("타이머 동기화와 집중 기록 제공")}
                </td>
              </tr>
              <tr>
                <td>{translate("GPT Store Action 저장")}</td>
                <td>
                  {translate(
                    "저장 요청 ID, 프로젝트 이름·색상, 로드맵 단계의 제목·설명·시작일·목표일, 할 일의 제목·메모·예상 소요시간·우선순위·예정일. 이 정보는 이용자가 저장을 명시적으로 확인하고 Molip OAuth로 계정 연결을 승인한 요청에 한해 ChatGPT에서 Molip으로 전송됩니다.",
                  )}
                </td>
                <td>
                  {translate(
                    "확인한 로드맵을 인증된 Molip 계정에 저장하고 중복 저장 방지",
                  )}
                </td>
              </tr>
              <tr>
                <td>{translate("기술 정보")}</td>
                <td>
                  {translate(
                    "인증 세션, 중복 요청 방지 키, 요청 ID, 일방향 요청 지문(해시), 최대 24시간 보관하는 응답 캐시, IP 주소, 브라우저·기기 정보, 접속·오류·보안 기록. 프로젝트나 할 일을 삭제하면 프로젝트 이름·색상 또는 할 일 내용은 즉시 제거되고, 중복 처리 방지를 위한 요청 ID·일방향 요청 지문(해시)·내용 없는 재실행 표식만 삭제 후 최대 24시간 남을 수 있습니다.",
                  )}
                </td>
                <td>
                  {translate("로그인 유지, 중복 처리 방지, 보안과 장애 대응")}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="legal-callout">
          {translate(
            "할 일과 메모는 자유 입력란입니다. 건강·금융·신분증 번호 등 불필요한 민감정보는 입력하지 마세요.",
          )}
        </p>
        <p>
          {translate(
            "운영자는 이미 저장된 정보로 가입 수, 활성 이용자 수, 집중 세션 수처럼 개인을 식별할 수 없는 집계 수치만 산출해 서비스 운영에 참고하며, 이를 위해 정보를 추가로 수집하거나 개인별 이용 행태를 분석하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-source">
        <h2 id="privacy-source">{translate("3. 처리 근거와 수집 방법")}</h2>
        <ul>
          <li>
            {translate(
              "계정·할 일·집중 정보는 이용자가 가입하거나 기능을 사용할 때 직접 입력 또는 생성됩니다.",
            )}
          </li>
          <li>
            {translate(
              "핵심 정보는 서비스 계약의 체결·이행을 위해, 보안 기록은 안전한 운영과 정당한 이익을 위해 필요한 범위에서 처리합니다.",
            )}
          </li>
          <li>
            {translate(
              "별도 동의가 법적으로 필요한 선택 기능은 목적과 항목을 먼저 알리고 동의를 받습니다.",
            )}
          </li>
          <li>
            {translate(
              "GPT Store Action 저장 정보는 이용자가 ChatGPT에서 저장 내용을 확인하고 Molip OAuth 연결과 저장을 승인할 때 ChatGPT로부터 수집됩니다.",
            )}
          </li>
        </ul>
      </section>

      <section aria-labelledby="privacy-retention">
        <h2 id="privacy-retention">{translate("4. 보유 및 파기 기간")}</h2>
        <div
          className="legal-table-wrap"
          role="region"
          aria-labelledby="privacy-retention"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">{translate("처리 정보")}</th>
                <th scope="col">{translate("보유 기간")}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{translate("계정과 서비스 데이터")}</td>
                <td>
                  {translate(
                    "계정 유지 기간. 설정에서 계정을 삭제하면 운영 데이터베이스의 계정·프로젝트·할 일·집중 기록을 즉시 삭제합니다.",
                  )}
                </td>
              </tr>
              <tr>
                <td>
                  {translate("삭제한 할 일의 내용과 연결된 집중 기록")}
                </td>
                <td>
                  {translate(
                    "일반 화면에서 제거하는 즉시 삭제",
                  )}
                </td>
              </tr>
              <tr>
                <td>{translate("최소 삭제 처리 식별자")}</td>
                <td>{translate("삭제일로부터 최대 30일")}</td>
              </tr>
              <tr>
                <td>{translate("중복 요청 방지 기록")}</td>
                <td>
                  {translate(
                    "24시간 동안 유효하며 만료 후 시간별 정리 작업의 제한된 배치에서 삭제",
                  )}
                </td>
              </tr>
              <tr>
                <td>{translate("Molip OAuth 브로커 기록")}</td>
                <td>
                  {translate(
                    "인증 요청은 최대 10분, 접근 토큰은 최대 1시간, 갱신 토큰과 승인 기록은 최대 30일. 인증 코드와 접근 토큰은 사용·만료·철회 시 사용할 수 없게 하고, 사용 완료된 갱신 토큰 해시는 재사용 탐지를 위해 토큰 패밀리 만료까지 최대 30일 보관한 뒤 시간별 제한 배치에서 삭제",
                  )}
                </td>
              </tr>
              <tr>
                <td>{translate("브라우저의 저장 전 복구본")}</td>
                <td>
                  {translate(
                    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제",
                  )}
                </td>
              </tr>
              <tr>
                <td>{translate("인프라 접속·오류·보안 기록")}</td>
                <td>
                  {translate(
                    "Supabase Free 플랜의 API·데이터베이스 로그는 현재 최대 1일, Vercel Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 현재 최대 1시간, Sentry 오류 이벤트는 현재 플랜 기준 30일",
                  )}
                </td>
              </tr>
              <tr>
                <td>{translate("데이터베이스 백업 사본")}</td>
                <td>
                  {translate(
                    "데이터베이스 전체를 매일 암호화해 백업하며, 각 백업 사본은 생성일로부터 7일 뒤 자동 삭제. 삭제된 데이터도 삭제 전에 만든 백업 사본에는 그 사본의 생성일로부터 최대 7일 남을 수 있음",
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          {translate(
            "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-processors">
        <h2 id="privacy-processors">
          {translate("5. 처리위탁과 국외 이전")}
        </h2>
        <p>
          {translate(
            "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때, 오류가 발생할 때(Sentry), 매일 백업할 때(GitHub) 암호화된 네트워크를 통해 발생합니다.",
          )}
        </p>
        <div
          className="legal-table-wrap"
          role="region"
          aria-labelledby="privacy-processors"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">{translate("사업자")}</th>
                <th scope="col">{translate("역할과 처리 정보")}</th>
                <th scope="col">{translate("이전 국가·지역")}</th>
                <th scope="col">{translate("보유 기준")}</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Supabase Pte. Ltd.</td>
                <td>
                  {translate(
                    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보",
                  )}
                </td>
                <td>
                  {translate(
                    "일본(도쿄 데이터베이스 리전) 및 Supabase와 하위처리자가 운영하는 지역",
                  )}
                </td>
                <td>
                  {translate(
                    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용",
                  )}
                </td>
              </tr>
              <tr>
                <td>Vercel Inc.</td>
                <td>
                  {translate(
                    "웹 애플리케이션 호스팅, CDN 전송과 Molip API 역방향 프록시: IP 주소, HTTP 요청 정보, 브라우저·기기 정보, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰, 접속·오류·보안 기록",
                  )}
                </td>
                <td>
                  {translate(
                    "미국(주요 처리 시설) 및 요청이 전달되는 Vercel 글로벌 CDN·하위처리자 지역",
                  )}
                </td>
                <td>
                  {translate(
                    "현재 Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 최대 1시간. 배포된 정적 파일은 배포 유지 기간, 그 밖의 정보는 Vercel의 계약·개인정보 처리 기준과 법적 의무에 필요한 기간",
                  )}
                </td>
              </tr>
              <tr>
                <td>Google LLC</td>
                <td>
                  {translate(
                    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답",
                  )}
                </td>
                <td>
                  {translate("미국 및 Google 데이터센터 운영 지역")}
                </td>
                <td>
                  {translate(
                    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제",
                  )}
                </td>
              </tr>
              <tr>
                <td>Functional Software, Inc. (Sentry)</td>
                <td>
                  {translate(
                    "오류 모니터링: 이메일·식별자를 제거한 오류 종류와 메시지, 코드 위치, 요청 ID, 쿼리 문자열을 뺀 화면 경로, 브라우저·기기 정보, 전송 과정에서 확인되는 IP 주소. 오류가 발생한 경우에만 전송",
                  )}
                </td>
                <td>{translate("미국(Sentry US 리전)")}</td>
                <td>
                  {translate(
                    "현재 플랜 기준 30일 보관한 뒤 Sentry의 보유 기준에 따라 삭제",
                  )}
                </td>
              </tr>
              <tr>
                <td>GitHub, Inc.</td>
                <td>
                  {translate(
                    "데이터베이스 백업의 생성·복원 시험·보관: 계정, 서비스 데이터와 기술 정보를 담은 데이터베이스 전체 사본. 백업 작업이 실행되는 동안에만 평문으로 처리하고 암호화해 보관",
                  )}
                </td>
                <td>
                  {translate("미국 및 GitHub와 하위처리자가 운영하는 지역")}
                </td>
                <td>{translate("백업 생성일로부터 7일 뒤 자동 삭제")}</td>
              </tr>
              <tr>
                <td>OpenAI OpCo, LLC</td>
                <td>
                  {translate(
                    "선택적 ChatGPT·GPT Action OAuth 클라이언트: ChatGPT 사용자 입력, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰",
                  )}
                </td>
                <td>
                  {translate(
                    "미국 및 OpenAI와 하위처리자가 운영하는 지역",
                  )}
                </td>
                <td>
                  {translate(
                    "Molip 인증 코드는 일회성 교환에 사용. OpenAI 측 접근·갱신 토큰은 연결 해제·만료·철회 시까지, 사용자 입력과 Action 요청·응답은 ChatGPT 설정과 OpenAI 보유 기준에 따라 처리되며 법적 의무 이행 기간은 예외",
                  )}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          {translate(
            "Vercel·Supabase와 Google 처리는 Molip 웹 서비스 제공에 필수이며, Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. Sentry와 GitHub 처리는 오류 대응과 데이터 복구 등 안정적인 운영에 필요합니다. OpenAI 처리는 이용자가 ChatGPT의 Molip Roadmap GPT와 OAuth Action을 선택해 연결·실행할 때만 발생하며 웹앱 이용에는 필수가 아닙니다. 이용자는 Molip 계정과 저장 내용을 삭제하고 Google 계정 설정에서 Molip 연결을 해제할 수 있습니다. Molip 설정에서 GPT 연결을 해제하면 Molip 측 Action 승인과 토큰이 철회되며, ChatGPT의 연결 관리에서도 Molip 연결을 해제하면 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-sharing">
        <h2 id="privacy-sharing">{translate("6. 제공, 광고와 AI")}</h2>
        <p>
          {translate(
            "Molip 웹앱에 이미 저장된 계정·프로젝트·할 일·로드맵·집중 데이터는 이용자의 별도 요청 없이 GPT 또는 다른 AI 모델로 전송되지 않습니다. Molip은 웹앱 데이터나 GPT Store Action으로 받은 정보를 광고, 이용 행태 분석 또는 AI 학습에 사용하지 않습니다. GPT Store Action을 통한 저장은 아래 6-2항에 따라 이용자가 요청하고 승인한 경우에만 처리합니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-roadmap-plugin">
        <h2 id="privacy-roadmap-plugin">
          {translate("6-1. Molip Roadmap Codex 플러그인")}
        </h2>
        <p>
          {translate(
            "이 6-1항은 Codex 안에서 동작하는 Molip Roadmap skills-only 플러그인에만 적용됩니다. 이 플러그인은 아래 6-2항의 GPT Store Action과 별개이며, MCP 서버·Molip API·OAuth 또는 그 밖의 외부 처리 서버에 연결하지 않습니다.",
          )}
        </p>
        <p className="legal-callout">
          {translate("Codex 플러그인 조항 시행일")}: {" "}
          <time dateTime={pluginLegalVersion}>{pluginLegalVersion}</time>
        </p>
        <ul>
          <li>
            {translate(
              "Molip은 이용자가 Codex의 skills-only 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.",
            )}
          </li>
          <li>
            {translate(
              "Codex 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.",
            )}
          </li>
          <li>
            {translate(
              "Molip은 이 Codex 플러그인의 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.",
            )}
          </li>
          <li>
            {translate(
              "Codex에서의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.",
            )}
          </li>
        </ul>
        <p>
          {translate(
            "Codex 플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-roadmap-action">
        <h2 id="privacy-roadmap-action">
          {translate("6-2. Molip Roadmap GPT Store Action")}
        </h2>
        <p>
          {translate(
            "GPT Store에서 제공하는 별도의 Molip Roadmap GPT는 이용자가 생성된 계획을 확인하고 저장을 명시적으로 승인하며 Molip OAuth로 본인 계정 연결을 허용한 경우에만 확인 후 저장 Action을 호출합니다.",
          )}
        </p>
        <ul>
          <li>
            {translate(
              "ChatGPT는 Action을 호출할 때 저장 요청 ID와 프로젝트, 로드맵 단계, 할 일 필드 중 저장에 필요한 값만 Molip으로 보냅니다. Molip은 이를 OAuth로 확인된 이용자의 Molip 계정에 저장합니다.",
            )}
          </li>
          <li>
            {translate(
              "OpenAI OpCo, LLC는 ChatGPT 및 GPT Action OAuth 클라이언트로서 이용자가 ChatGPT에 입력한 내용, Molip으로 보내는 구조화된 Action 요청과 Molip의 최소 응답, OpenAI의 GPT Action OAuth 콜백으로 전달되는 Molip 인증 코드 및 토큰 교환으로 받은 접근·갱신 토큰을 처리합니다.",
            )}
          </li>
          <li>
            {translate(
              "Molip Action API는 저장 처리 시 계정 확인용 Molip OAuth 접근 토큰과 구조화된 Action 요청 본문을 받습니다. Molip의 OAuth 인증 서버는 인증 코드와 접근·갱신 토큰 교환을 처리하지만, Action API 자체는 인증 코드나 갱신 토큰을 받지 않습니다. Google 비밀번호·Google 접근 토큰·Google 인증 코드 등 Google 자격 증명과 Action 요청 본문 밖의 ChatGPT 대화 또는 전체 대화 기록도 Molip Action API로 전송되지 않습니다.",
            )}
          </li>
          <li>
            {translate(
              "이용자는 Molip에서 저장된 프로젝트와 할 일을 삭제하거나 계정을 삭제할 수 있습니다. Action으로 저장된 내용에는 이 방침의 계정·서비스 데이터 보유 및 삭제 기준이 동일하게 적용됩니다.",
            )}
          </li>
          <li>
            {translate(
              "이용자는 Molip 설정의 GPT 연결 해제로 Molip 측 모든 Action 승인을 철회하고 활성 접근·갱신 토큰 해시와 아직 교환되지 않은 본인 승인 코드를 삭제할 수 있습니다. ChatGPT의 연결 관리에서도 Molip 연결을 해제하여 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다. OpenAI가 보유하는 사용자 입력·Action 요청·응답·OAuth 토큰의 삭제 시점은 OpenAI의 적용되는 설정과 보유 기준을 따릅니다. Molip은 인증 코드와 토큰 원문을 저장하지 않고 SHA-256 해시만 저장하며, 승인 기록에는 사용자·클라이언트·권한·시각 등 최소 정보만 남깁니다. 인증 코드는 1회 사용 즉시, 접근 토큰은 1시간 만료 또는 철회 시 사용할 수 없게 되고, 활성 갱신 토큰과 승인은 최대 30일 뒤 만료됩니다. 사용 완료된 갱신 토큰 해시는 탈취 토큰 재사용을 탐지하기 위해 해당 토큰 패밀리 만료 시점까지 최대 30일 보관하며, 보유기간이 끝난 기록은 시간별 제한 배치에서 삭제합니다. 법적 의무·보안 대응에 필요한 기록만 예외적으로 분리 보관될 수 있습니다.",
            )}
          </li>
        </ul>
      </section>

      <section aria-labelledby="privacy-mcp">
        <h2 id="privacy-mcp">{translate("6-3. ChatGPT MCP 연결")}</h2>
        <p>{translate("ChatGPT MCP 연결은 위 GPT Action과 같은 저장 항목, OAuth 인증, 보유 기간과 철회 기준을 사용합니다. 미리보기는 저장하지 않으며, 확인한 로드맵만 새 프로젝트로 저장합니다. 기존 프로젝트 조회·수정·삭제 권한은 제공하지 않습니다. Molip 설정의 GPT 연결 해제는 MCP 승인과 토큰도 함께 철회합니다.")}</p>
      </section>

      <section aria-labelledby="privacy-device">
        <h2 id="privacy-device">
          {translate("7. 브라우저 저장 정보와 이용자 기기")}
        </h2>
        <p>
          {translate(
            "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-rights">
        <h2 id="privacy-rights">{translate("8. 이용자의 권리")}</h2>
        <p>
          {translate(
            "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 GPT 연결 해제 기능으로 Molip 측 Action 승인을 철회할 수 있고, 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있습니다. 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-security">
        <h2 id="privacy-security">{translate("9. 파기와 안전성 확보")}</h2>
        <p>
          {translate(
            "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 데이터베이스 백업은 암호화한 상태로만 보관하고 복호화 키는 운영자만 오프라인으로 보관하며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-children">
        <h2 id="privacy-children">{translate("10. 아동의 개인정보")}</h2>
        <p>
          {translate(
            "몰입은 만 14세 미만의 가입을 허용하지 않습니다. 만 14세 미만 이용자의 정보가 확인되면 계정을 중지하고 필요한 확인 후 삭제합니다. 거주 국가가 더 높은 최소 연령을 정하면 그 기준이 적용됩니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-contact">
        <h2 id="privacy-contact">{translate("11. 문의와 권리 구제")}</h2>
        <p>
          <a href={`mailto:${contactEmail}`}>{contactEmail}</a>{" "}
          {translate(
            "로 권리 요청이나 불만을 보낼 수 있습니다. 운영자는 본인 확인에 필요한 최소 정보만 요청하고 적용 법률의 기한 안에 답변합니다. 이용자는 거주 지역의 개인정보 감독기관에도 도움을 요청할 수 있습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="privacy-change">
        <h2 id="privacy-change">{translate("12. 방침의 변경과 언어")}</h2>
        <p>
          {translate(
            "방침을 바꾸면 시행 전에 서비스에서 알립니다. 권리에 중대한 영향을 주는 변경은 충분한 기간을 두고 안내합니다. 한국어·영어·일본어·중국어 간 의미를 일치시키며, 번역 차이가 있더라도 이용자 거주지의 강행 법률상 권리는 제한되지 않습니다. 중국어 제공만으로 중국 본토를 별도 출시 지역으로 의미하지 않습니다.",
          )}
        </p>
      </section>

      <nav
        className="legal-next-document"
        aria-label={translate("다른 법적 문서")}
      >
        <span>{translate("함께 확인해 주세요")}</span>
        <a href="/terms">{translate("이용약관 보기")}</a>
      </nav>
    </article>
  );
}

function TermsOfService() {
  const { t: translate } = useLegalI18n();
  return (
    <article className="legal-document" aria-labelledby="terms-title">
      <header className="legal-document-heading">
        <p>Terms of service</p>
        <h1 id="terms-title">{translate("서비스 이용약관")}</h1>
        <p>
          {translate(
            "이 약관은 무료 할 일·집중 서비스 몰입의 이용 조건과 운영자와 이용자의 권리·책임을 정합니다.",
          )}
        </p>
        <DocumentMeta />
      </header>

      <section aria-labelledby="terms-operator">
        <h2 id="terms-operator">{translate("1. 운영자와 적용 범위")}</h2>
        <p>
          {translate("서비스 운영자는")} {operatorName}
          {translate(
            "이며 공식 서비스 주소는",
          )}
          {" "}
          <a href={serviceDomain}>{serviceDomain}</a>
          {translate(
            "입니다. 이 약관은 Molip 웹 서비스, 공개된 Molip Roadmap Codex 플러그인과 Molip Roadmap GPT Store Action에 적용됩니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-service">
        <h2 id="terms-service">{translate("2. 제공하는 서비스")}</h2>
        <ul>
          <li>
            {translate("Google 계정을 통한 필수 로그인과 인증")}
          </li>
          <li>
            {translate(
              "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.",
            )}
          </li>
          <li>
            {translate("집중 타이머와 일간·주간·월간 집중 기록")}
          </li>
        </ul>
        <p>
          {translate(
            "현재 Molip 웹앱과 Molip의 GPT Store Action은 Molip 이용료가 없고 결제 기능을 제공하지 않습니다. 다만 ChatGPT 이용 자격·구독료, 인터넷 접속료 등 제3자 비용은 각 제공자의 조건에 따릅니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 Molip이 비용을 청구하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-roadmap-plugin">
        <h2 id="terms-roadmap-plugin">
          {translate("2-1. Molip Roadmap Codex 플러그인")}
        </h2>
        <p>
          {translate(
            "Molip Roadmap Codex 플러그인은 Codex에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. 이 플러그인은 Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.",
          )}
        </p>
        <p className="legal-callout">
          {translate("Codex 플러그인 조항 시행일")}: {" "}
          <time dateTime={pluginLegalVersion}>{pluginLegalVersion}</time>
        </p>
      </section>

      <section aria-labelledby="terms-roadmap-action">
        <h2 id="terms-roadmap-action">
          {translate("2-2. Molip Roadmap GPT Store Action")}
        </h2>
        <p>
          {translate(
            "Molip Roadmap GPT Store Action은 이용자가 ChatGPT에서 생성된 계획을 검토하고 Molip 저장을 명시적으로 확인한 뒤 Molip OAuth로 본인 계정 연결을 승인한 경우에만 해당 계획을 인증된 Molip 계정에 저장합니다. Action이 저장 성공을 알리기 전에는 저장된 것으로 보아서는 안 됩니다. Action은 알림이나 캘린더 일정을 만들지 않습니다. 이용자는 Molip 설정에서 GPT 연결을 해제해 Molip 측 저장 권한과 활성 토큰을 철회할 수 있습니다. 생성된 계획의 정확성과 적합성은 이용자가 검토해야 하며, ChatGPT 사용에는 OpenAI의 약관과 정책이, Molip 저장에는 이 약관과 개인정보 처리방침이 적용됩니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-account">
        <h2 id="terms-account">{translate("3. 가입과 계정")}</h2>
        <ul>
          <li>
            {translate(
              "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.",
            )}
          </li>
          <li>
            {translate(
              "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.",
            )}
          </li>
          <li>
            {translate(
              "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.",
            )}
          </li>
          <li>
            {translate(
              "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.",
            )}
          </li>
        </ul>
      </section>

      <section aria-labelledby="terms-content">
        <h2 id="terms-content">{translate("4. 이용자 데이터와 권리")}</h2>
        <p>
          {translate(
            "프로젝트명, 할 일과 메모 등 이용자가 입력한 내용의 권리는 이용자에게 유지됩니다. 이용자는 몰입에 해당 내용을 저장·동기화·표시하고 알림 설정을 저장하며 장애와 보안 문제를 처리하는 데 필요한 범위의 권한만 부여합니다. 몰입은 이를 광고나 AI 학습에 사용하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-prohibited">
        <h2 id="terms-prohibited">{translate("5. 금지 행위")}</h2>
        <ul>
          <li>{translate("타인의 계정이나 개인정보를 무단으로 이용하는 행위")}</li>
          <li>
            {translate(
              "서비스에 과도한 부하를 주거나 보안·접근통제를 우회하는 행위",
            )}
          </li>
          <li>
            {translate("불법 또는 타인의 권리를 침해하는 내용을 저장하는 행위")}
          </li>
          <li>
            {translate(
              "악성 코드, 자동화된 공격 또는 서비스 운영을 방해하는 행위",
            )}
          </li>
        </ul>
      </section>

      <section aria-labelledby="terms-operation">
        <h2 id="terms-operation">{translate("6. 변경, 점검과 중단")}</h2>
        <p>
          {translate(
            "운영자는 보안, 안정성, 법령 준수 또는 기능 개선을 위해 서비스를 변경하거나 잠시 중단할 수 있습니다. 중요한 영향이 있으면 가능한 범위에서 이유와 일정을 미리 알리고, 긴급한 장애·보안 사고는 복구 후 지체 없이 알립니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-timer">
        <h2 id="terms-timer">
          {translate("7. 타이머와 알림 설정의 한계")}
        </h2>
        <p>
          {translate(
            "현재 웹 버전은 알림 설정을 저장하지만 알림을 발송하지 않습니다. 타이머와 향후 제공될 수 있는 알림은 네트워크, 브라우저의 백그라운드 제한, 기기 설정과 외부 서비스 상태에 따라 늦거나 누락될 수 있습니다. 생명·안전, 의료, 법적 기한처럼 실패 시 중대한 피해가 생기는 용도의 유일한 수단으로 사용해서는 안 됩니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-termination">
        <h2 id="terms-termination">{translate("8. 이용 종료와 계정 삭제")}</h2>
        <p>
          {translate(
            "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 삭제 전에 만든 암호화 백업 사본에는 그 사본의 생성일로부터 최대 7일 동안 남아 있다가 자동 삭제됩니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.",
          )}
        </p>
        <p>
          {translate(
            "중대한 약관 위반이나 보안 위험이 있으면 이용을 제한할 수 있습니다. 가능한 경우 사유와 이의 제기 방법을 알리며, 긴급 위험은 먼저 제한한 뒤 안내할 수 있습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-liability">
        <h2 id="terms-liability">{translate("9. 책임과 법정 권리")}</h2>
        <p>
          {translate(
            "운영자와 이용자는 자신의 귀책 사유로 생긴 직접 손해에 대해 적용 법률이 정한 범위에서 책임을 집니다. 이 약관은 운영자의 고의·중대한 과실에 대한 책임, 생명·신체 손해 또는 법률상 배제할 수 없는 소비자 권리를 제한하지 않습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-change">
        <h2 id="terms-change">{translate("10. 약관 변경")}</h2>
        <p>
          {translate(
            "일반적인 변경은 시행 7일 전, 이용자에게 불리하거나 중요한 변경은 시행 30일 전에 적용일과 이유를 알립니다. 법률상 별도 동의가 필요한 변경은 동의를 받습니다. 시행 전에 계정을 삭제해 이용을 종료할 수 있습니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-law">
        <h2 id="terms-law">
          {translate("11. 문의, 준거법과 분쟁 해결")}
        </h2>
        <p>
          <a href={`mailto:${contactEmail}`}>{contactEmail}</a>{" "}
          {translate(
            "로 문의할 수 있습니다. 이 약관에는 대한민국 법률을 적용하고 분쟁은 민사소송법상 관할 법원에서 해결합니다. 다만 이용자 거주지의 소비자보호·개인정보보호 강행 법률이 더 유리한 권리를 보장하면 그 권리가 우선합니다.",
          )}
        </p>
      </section>

      <section aria-labelledby="terms-language">
        <h2 id="terms-language">{translate("12. 언어")}</h2>
        <p>
          {translate(
            "네 언어 문서는 같은 의미로 관리합니다. 해석 차이가 있으면 한국어본을 참고하되, 그로 인해 적용 법률상 이용자의 권리가 제한되지는 않습니다. 중국어 문서 제공은 중국 본토에서의 별도 출시를 의미하지 않습니다.",
          )}
        </p>
      </section>

      <nav
        className="legal-next-document"
        aria-label={translate("다른 법적 문서")}
      >
        <span>{translate("함께 확인해 주세요")}</span>
        <a href="/privacy">{translate("개인정보 처리방침 보기")}</a>
      </nav>
    </article>
  );
}

function SupportPage() {
  const { t: translate } = useLegalI18n();
  return (
    <article className="legal-document" aria-labelledby="support-title">
      <header className="legal-document-heading">
        <p>Support</p>
        <h1 id="support-title">{translate("고객지원")}</h1>
        <p>
          {translate(
            "Molip 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.",
          )}
        </p>
        <DocumentMeta version={pluginLegalVersion} />
      </header>

      <section aria-labelledby="support-contact">
        <h2 id="support-contact">{translate("1. 연락 방법")}</h2>
        <dl className="legal-facts">
          <div>
            <dt>{translate("운영자")}</dt>
            <dd>{operatorName}</dd>
          </div>
          <div>
            <dt>{translate("고객지원 이메일")}</dt>
            <dd>
              <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
            </dd>
          </div>
          <div>
            <dt>{translate("공식 서비스")}</dt>
            <dd>
              <a href={serviceDomain}>{serviceDomain}</a>
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="support-scope">
        <h2 id="support-scope">{translate("2. 지원 범위")}</h2>
        <ul>
          <li>{translate("몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능")}</li>
          <li>{translate("Molip Roadmap Codex 플러그인의 설치, 사용 방법과 결과 오류")}</li>
          <li>{translate("Molip Roadmap GPT Store Action의 OAuth 연결, 확인 후 저장과 결과 오류")}</li>
          <li>{translate("개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의")}</li>
          <li>{translate("접근성 문제, 보안 우려와 서비스 오류 제보")}</li>
        </ul>
      </section>

      <section aria-labelledby="support-safe-reporting">
        <h2 id="support-safe-reporting">{translate("3. 안전하게 문의하기")}</h2>
        <p>
          {translate(
            "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.",
          )}
        </p>
      </section>

      <nav
        className="legal-next-document"
        aria-label={translate("다른 법적 문서")}
      >
        <span>{translate("함께 확인해 주세요")}</span>
        <a href="/privacy">{translate("개인정보 처리방침")}</a>
        <a href="/terms">{translate("이용약관")}</a>
      </nav>
    </article>
  );
}

function LegalPageContent({ kind }: { kind: LegalPageKind }) {
  const { locale, t: translate } = useLegalI18n();

  useEffect(() => {
    return applyLegalPageMeta(kind, locale);
  }, [kind, locale]);

  return (
    <div className="legal-site">
      <a className="legal-skip-link" href="#main-content">
        {translate("본문으로 건너뛰기")}
      </a>
      <LegalHeader active={kind} />
      <main className="legal-page" id="main-content" tabIndex={-1}>
        {kind === "privacy"
          ? <PrivacyPolicy />
          : kind === "terms"
            ? <TermsOfService />
            : <SupportPage />}
      </main>
      <LegalFooter />
    </div>
  );
}

export function applyLegalPageMeta(
  kind: LegalPageKind,
  locale: SupportedLocale,
  targetDocument: Document = document,
): () => void {
  const previousTitle = targetDocument.title;
  const meta = getLegalPageMeta(kind, locale);
  const canonicalUrl = `${serviceDomain}/${kind}`;
  const siteName = locale === "ko" ? "몰입 Molip" : "Molip";
  const metaUpdates = [
    ['meta[name="description"]', meta.description],
    ['meta[property="og:title"]', meta.title],
    ['meta[property="og:description"]', meta.description],
    ['meta[property="og:site_name"]', siteName],
    ['meta[property="og:url"]', canonicalUrl],
    ['meta[name="twitter:title"]', meta.title],
    ['meta[name="twitter:description"]', meta.description],
  ] as const;
  const previousMeta = metaUpdates.map(([selector, content]) => {
    const element = targetDocument.querySelector<HTMLMetaElement>(selector);
    const previousContent = element?.content;
    if (element) element.content = content;
    return { element, previousContent };
  });
  const canonical = targetDocument.querySelector<HTMLLinkElement>(
    'link[rel="canonical"]',
  );
  const previousCanonical = canonical?.href;
  if (canonical) canonical.href = canonicalUrl;

  targetDocument.title = meta.title;

  return () => {
    targetDocument.title = previousTitle;
    for (const { element, previousContent } of previousMeta) {
      if (element && previousContent !== undefined) {
        element.content = previousContent;
      }
    }
    if (canonical && previousCanonical !== undefined) {
      canonical.href = previousCanonical;
    }
  };
}

export default function LegalPage({
  kind,
  locale: localeOverride,
}: {
  kind: LegalPageKind;
  locale?: SupportedLocale;
}) {
  return (
    <LegalLocaleOverride.Provider value={localeOverride ?? null}>
      <LegalPageContent kind={kind} />
    </LegalLocaleOverride.Provider>
  );
}
