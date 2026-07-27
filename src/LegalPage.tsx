import { useEffect } from "react";

export type LegalPageKind = "privacy" | "terms";

const writtenAt = "2026-07-27";

const pageMeta: Record<
  LegalPageKind,
  { title: string; description: string }
> = {
  privacy: {
    title: "개인정보 처리방침 · 몰입",
    description:
      "몰입 서비스가 처리하는 개인정보와 이용자의 권리를 안내합니다.",
  },
  terms: {
    title: "서비스 이용약관 · 몰입",
    description:
      "몰입 서비스의 이용 조건과 운영 원칙을 안내합니다.",
  },
};

export function resolveLegalPage(pathname: string): LegalPageKind | null {
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/privacy") return "privacy";
  if (normalizedPath === "/terms") return "terms";
  return null;
}

function ConfirmationBadge() {
  return <span className="legal-confirmation-badge">공개 전 확인 필요</span>;
}

function LegalHeader({ active }: { active: LegalPageKind }) {
  return (
    <header className="legal-header">
      <a className="legal-brand" href="/" aria-label="몰입 홈으로 이동">
        <img src="/assets/figma/brand-mark.svg" alt="" />
        <span>몰입</span>
      </a>
      <nav aria-label="법적 문서">
        <a
          href="/privacy"
          aria-current={active === "privacy" ? "page" : undefined}
        >
          개인정보 처리방침
        </a>
        <a
          href="/terms"
          aria-current={active === "terms" ? "page" : undefined}
        >
          서비스 이용약관
        </a>
      </nav>
    </header>
  );
}

function ReviewNotice({ kind }: { kind: LegalPageKind }) {
  return (
    <aside className="legal-review-notice" aria-labelledby={`${kind}-review-title`}>
      <div>
        <ConfirmationBadge />
        <h2 id={`${kind}-review-title`}>운영 정보 확인 후 최종 공개해야 합니다.</h2>
      </div>
      <p>
        이 문서는 현재 코드에서 확인되는 서비스 동작을 기준으로 작성한 검토본입니다.
        운영자의 법적 명칭·주소·연락처, 개인정보 보호 문의처, 수탁사 계약 법인과
        처리 국가·리전, 정확한 보유·파기 기간 및 시행일은 저장소만으로 확인할 수
        없어 임의로 기재하지 않았습니다.
      </p>
    </aside>
  );
}

function LegalFooter() {
  return (
    <footer className="legal-footer">
      <a className="legal-brand" href="/" aria-label="몰입 홈으로 이동">
        <img src="/assets/figma/brand-mark.svg" alt="" />
        <span>몰입</span>
      </a>
      <p>해야 할 일은 선명하게. 집중은 조용하게.</p>
    </footer>
  );
}

function PrivacyPolicy() {
  return (
    <article className="legal-document" aria-labelledby="privacy-title">
      <header className="legal-document-heading">
        <p>Privacy policy</p>
        <h1 id="privacy-title">개인정보 처리방침</h1>
        <p>
          몰입은 할 일과 집중 기록을 제공하는 과정에서 필요한 정보만 처리하고,
          이용자가 자신의 정보를 이해하고 통제할 수 있도록 노력합니다.
        </p>
        <dl className="legal-document-meta">
          <div>
            <dt>작성 기준일</dt>
            <dd>
              <time dateTime={writtenAt}>2026년 7월 27일</time>
            </dd>
          </div>
          <div>
            <dt>시행일</dt>
            <dd>
              <ConfirmationBadge />
            </dd>
          </div>
        </dl>
      </header>

      <ReviewNotice kind="privacy" />

      <section aria-labelledby="privacy-operator">
        <h2 id="privacy-operator">1. 개인정보처리자</h2>
        <dl className="legal-facts">
          <div>
            <dt>운영자</dt>
            <dd>
              법적 명칭 및 사업자 정보 <ConfirmationBadge />
            </dd>
          </div>
          <div>
            <dt>주소·대표 연락처</dt>
            <dd>
              운영 주소 및 연락 수단 <ConfirmationBadge />
            </dd>
          </div>
          <div>
            <dt>개인정보 보호 문의</dt>
            <dd>
              책임자 또는 담당 부서와 이메일 <ConfirmationBadge />
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="privacy-purpose">
        <h2 id="privacy-purpose">2. 처리 목적</h2>
        <div className="legal-table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">목적</th>
                <th scope="col">이용 내용</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>계정과 인증</td>
                <td>회원 식별, 로그인 상태 유지, 계정 시간대 적용</td>
              </tr>
              <tr>
                <td>할 일 관리</td>
                <td>프로젝트와 할 일의 생성·조회·수정·삭제 및 동기화</td>
              </tr>
              <tr>
                <td>집중 기록</td>
                <td>타이머 시작·일시정지·재개·종료와 일간·주간·월간 집계</td>
              </tr>
              <tr>
                <td>안전한 운영</td>
                <td>중복 요청 방지, 장애 대응, 사용자별 데이터 접근 통제</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="privacy-data">
        <h2 id="privacy-data">3. 처리하는 정보</h2>
        <div className="legal-table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">구분</th>
                <th scope="col">현재 구현에서 확인되는 항목</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>계정 정보</td>
                <td>
                  이메일, 시간대, 사용자 식별자, 인증 제공자 정보. 비밀번호는
                  Supabase Auth가 인증에 처리하며 몰입의 공개 애플리케이션
                  스키마에는 평문 비밀번호 필드가 없습니다.
                </td>
              </tr>
              <tr>
                <td>Google 로그인</td>
                <td>
                  이용자가 Google 로그인을 선택할 때 ID 토큰과 승인한 계정 정보.
                  실제 동의 범위와 저장 항목은 운영 설정 확인이 필요합니다.
                </td>
              </tr>
              <tr>
                <td>프로젝트·할 일</td>
                <td>
                  프로젝트 이름·색상, 할 일 제목·메모·우선순위, 계획 날짜,
                  시작·종료 시각, 자동 계산된 예상 시간, 완료 시각
                </td>
              </tr>
              <tr>
                <td>집중 기록</td>
                <td>
                  타이머 상태, 시작·일시정지·종료 시각, 집중 구간과 누적 시간,
                  이 정보로 계산한 일간·주간·월간 기록
                </td>
              </tr>
              <tr>
                <td>브라우저·접속 정보</td>
                <td>
                  브라우저에 저장되는 로그인 세션 정보. IP 주소, 브라우저·기기
                  정보 및 접속 기록은 호스팅·인증 사업자의 실제 로그 설정 확인이
                  필요합니다.
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="privacy-collection">
        <h2 id="privacy-collection">4. 수집·생성 방법</h2>
        <ul>
          <li>이용자가 가입, 설정, 프로젝트 및 할 일 화면에 직접 입력</li>
          <li>이용자가 타이머를 조작할 때 서버 시각을 기준으로 자동 생성</li>
          <li>선택적으로 Google 로그인 과정을 통해 전달</li>
          <li>서비스 접속과 이용 과정에서 브라우저·운영 인프라가 자동 처리</li>
        </ul>
      </section>

      <section aria-labelledby="privacy-retention">
        <h2 id="privacy-retention">5. 처리 및 보유 기간</h2>
        <p>
          현재 데이터베이스는 인증 계정이 삭제되면 연결된 프로필과 제품 데이터가
          함께 삭제되도록 구성되어 있습니다. 다만 사용자용 계정 삭제 화면과 운영
          절차는 아직 코드에서 확인되지 않으므로, 공개 전에 탈퇴 방법과 처리
          기한을 확정해야 합니다.
        </p>
        <ul>
          <li>
            계정·프로젝트·집중 기록: 회원 탈퇴 처리 시까지로 정할지 여부와
            백업 보존 기간 <ConfirmationBadge />
          </li>
          <li>
            삭제한 할 일: 현재 즉시 물리 삭제가 아니라 삭제 시각을 기록하는
            방식이므로 실제 파기 주기 <ConfirmationBadge />
          </li>
          <li>
            중복 요청 방지 기록: 24시간 만료 정보가 설정되어 있으나 물리 정리
            주기 <ConfirmationBadge />
          </li>
          <li>
            접속·보안 로그: 각 운영 사업자의 실제 보존 설정과 관련 법령 검토{" "}
            <ConfirmationBadge />
          </li>
        </ul>
        <p>
          관계 법령에 따라 별도 보존이 필요한 정보가 생기는 경우에는 해당 정보만
          분리하여 법정 기간 동안 보관합니다.
        </p>
      </section>

      <section aria-labelledby="privacy-provision">
        <h2 id="privacy-provision">6. 제3자 제공</h2>
        <p>
          현재 제품 코드에서는 이용자의 할 일이나 집중 기록을 판매하거나 광고
          사업자에게 제공하는 기능을 확인할 수 없습니다. 법령에 근거가 있거나
          이용자가 별도로 동의한 경우를 제외하고 개인정보를 제3자에게 제공하지
          않는 것을 원칙으로 합니다. Google 로그인 및 아래 운영 사업자와의
          관계가 제3자 제공인지 처리위탁인지에 관한 최종 분류는 실제 계약을
          기준으로 확인해야 합니다.
        </p>
      </section>

      <section aria-labelledby="privacy-processors">
        <h2 id="privacy-processors">7. 처리위탁 및 국외 이전</h2>
        <p>
          다음 서비스 사용은 코드와 배포 문서에서 확인되지만, 계약 상대 법인,
          처리 국가·리전, 이전 일시·방법과 보유 기간은 운영 계정에서 확인한 뒤
          공개해야 합니다.
        </p>
        <div className="legal-table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">서비스</th>
                <th scope="col">확인되는 역할</th>
                <th scope="col">공개 전 확인 사항</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Supabase</td>
                <td>인증, 데이터베이스, Edge Function API</td>
                <td>계약 법인, 처리 국가·리전, 이전·보유 조건</td>
              </tr>
              <tr>
                <td>Vercel</td>
                <td>웹 애플리케이션 호스팅과 전송</td>
                <td>계약 법인, 로그 항목, 처리 국가·리전과 보유 기간</td>
              </tr>
              <tr>
                <td>Google</td>
                <td>선택적 Google 로그인 및 웹 폰트 제공</td>
                <td>계약·서비스 주체, 전송 항목, 처리 국가와 보유 조건</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="legal-callout">
          국외 이전이 발생하는 경우 이전받는 자, 국가, 항목, 목적, 일시·방법,
          보유 기간, 법적 근거와 이전 거부 방법·효과를 확정하여 이 방침에
          반영합니다.
        </p>
      </section>

      <section aria-labelledby="privacy-destruction">
        <h2 id="privacy-destruction">8. 파기 절차와 방법</h2>
        <p>
          보유 목적이 끝난 개인정보는 확정된 내부 절차에 따라 복구하기 어려운
          방법으로 삭제하고, 종이 문서가 있는 경우 분쇄 또는 소각합니다. 현재 할
          일 삭제는 목록에서 제외하는 소프트 삭제 방식이므로 “삭제 즉시 완전
          파기”로 안내할 수 없습니다. 실제 자동 파기 작업, 백업 반영 시점과
          책임자를 공개 전에 확정해야 합니다.
        </p>
      </section>

      <section aria-labelledby="privacy-rights">
        <h2 id="privacy-rights">9. 이용자의 권리와 행사 방법</h2>
        <p>
          이용자는 자신의 개인정보 열람, 정정·삭제, 처리정지 및 동의 철회를
          요청할 수 있습니다. 현재 서비스 화면에서는 시간대와 프로젝트·할 일을
          수정하거나 삭제하고 로그아웃할 수 있습니다. 계정 전체 삭제와 그 밖의
          권리 요청을 접수할 문의처, 본인 확인 절차, 처리 기한은 공개 전에
          확정해야 합니다. 법정대리인은 관계 법령이 정한 범위에서 권리를 행사할
          수 있습니다.
        </p>
      </section>

      <section aria-labelledby="privacy-storage">
        <h2 id="privacy-storage">10. 브라우저 저장 정보와 자동 수집 장치</h2>
        <p>
          로그인 유지와 토큰 자동 갱신을 위해 Supabase 인증 세션이 이용자의
          브라우저 저장소에 보관됩니다. 이용자는 로그아웃하거나 브라우저의 사이트
          데이터를 지울 수 있으며, 이 경우 다시 로그인해야 할 수 있습니다.
          Google 로그인을 선택하면 Google이 자체 쿠키 또는 유사 기술을 처리할 수
          있습니다. 분석·광고 도구는 현재 제품 코드에서 확인되지 않았으며, 이후
          도입할 경우 목적과 거부 방법을 별도로 알립니다.
        </p>
      </section>

      <section aria-labelledby="privacy-security">
        <h2 id="privacy-security">11. 안전성 확보 조치</h2>
        <p>
          현재 구현에는 사용자 인증 토큰 확인, 사용자별 행 수준 접근통제(RLS),
          입력 검증, 중복 요청 방지 및 브라우저에 비밀 관리 키를 넣지 않는 구조가
          포함되어 있습니다. 운영 환경에서는 HTTPS, 최소 권한, 접근 기록 보호,
          백업·복구 및 운영자 접근통제의 실제 설정을 정기적으로 점검해야 합니다.
        </p>
      </section>

      <section aria-labelledby="privacy-children">
        <h2 id="privacy-children">12. 아동의 개인정보</h2>
        <p>
          서비스 대상 연령과 만 14세 미만 이용자의 가입 허용 여부는 아직 확정되지
          않았습니다. 만 14세 미만의 개인정보를 처리하는 경우 법정대리인 동의와
          확인 절차를 마련한 뒤 별도로 안내합니다.
        </p>
      </section>

      <section aria-labelledby="privacy-contact">
        <h2 id="privacy-contact">13. 문의 및 권익침해 구제</h2>
        <p>
          개인정보 관련 문의와 권리 요청을 받을 책임자 또는 담당 부서의 이름,
          이메일과 연락처는 <ConfirmationBadge /> 상태입니다. 공개 전 실제로
          수신·처리할 수 있는 연락 수단을 기재해야 합니다. 이용자는 개인정보
          침해가 발생한 경우 개인정보보호위원회가 운영하는 개인정보 포털 등 관계
          기관의 공식 절차를 이용할 수 있습니다.
        </p>
      </section>

      <section aria-labelledby="privacy-change">
        <h2 id="privacy-change">14. 방침의 변경</h2>
        <p>
          이 방침의 내용이 바뀌면 적용일 전에 서비스에서 알리고, 이용자의 권리에
          중대한 영향을 미치는 변경은 충분한 기간을 두고 명확히 안내합니다. 이전
          방침과 변경 이력을 지속적으로 확인할 수 있는 게시 방법은 공개 전에
          확정합니다.
        </p>
      </section>

      <nav className="legal-next-document" aria-label="다른 법적 문서">
        <span>함께 확인해 주세요</span>
        <a href="/terms">서비스 이용약관 보기</a>
      </nav>
    </article>
  );
}

function TermsOfService() {
  return (
    <article className="legal-document" aria-labelledby="terms-title">
      <header className="legal-document-heading">
        <p>Terms of service</p>
        <h1 id="terms-title">서비스 이용약관</h1>
        <p>
          이 약관은 이용자와 몰입 운영자 사이의 서비스 이용 조건과 서로의 권리,
          의무 및 책임을 정합니다.
        </p>
        <dl className="legal-document-meta">
          <div>
            <dt>작성 기준일</dt>
            <dd>
              <time dateTime={writtenAt}>2026년 7월 27일</time>
            </dd>
          </div>
          <div>
            <dt>시행일</dt>
            <dd>
              <ConfirmationBadge />
            </dd>
          </div>
        </dl>
      </header>

      <ReviewNotice kind="terms" />

      <section aria-labelledby="terms-operator">
        <h2 id="terms-operator">1. 운영자와 약관의 목적</h2>
        <p>
          이 약관은 할 일 관리와 집중 기록 서비스 “몰입”의 이용에 적용됩니다.
          계약 당사자인 운영자의 법적 명칭, 주소, 대표 연락처 및 사업자 정보는{" "}
          <ConfirmationBadge /> 상태이며 공개 전에 반드시 기재해야 합니다.
        </p>
      </section>

      <section aria-labelledby="terms-service">
        <h2 id="terms-service">2. 제공하는 서비스</h2>
        <p>현재 웹 애플리케이션은 다음 기능을 제공합니다.</p>
        <ul>
          <li>이메일·비밀번호 또는 선택적 Google 계정 로그인</li>
          <li>프로젝트와 할 일의 생성·조회·수정·삭제 및 동기화</li>
          <li>집중 타이머의 시작·일시정지·재개·종료</li>
          <li>할 일별 집중 시간과 일간·주간·월간 기록</li>
          <li>지원 브라우저에서 제공되는 실험적 Picture-in-Picture 웹 펫</li>
        </ul>
        <p>
          실험 기능은 브라우저와 운영체제 지원 여부에 따라 동작하지 않을 수
          있으며 핵심 할 일·타이머 기능과 구분하여 표시합니다.
        </p>
      </section>

      <section aria-labelledby="terms-agreement">
        <h2 id="terms-agreement">3. 약관의 게시와 동의</h2>
        <p>
          운영자는 이용자가 가입 전에 약관을 쉽게 확인할 수 있도록 게시하고,
          중요한 제한이나 변경 사항을 명확하게 안내해야 합니다. 가입 화면의 동의
          방식, 약관 버전과 동의 시각의 보관 방법은 현재 코드에서 확인되지 않아
          공개 전에 확정해야 합니다. 이용자는 동의하기 전에 이 약관과 개인정보
          처리방침을 확인할 수 있어야 합니다.
        </p>
      </section>

      <section aria-labelledby="terms-account">
        <h2 id="terms-account">4. 계정</h2>
        <ul>
          <li>이용자는 정확하고 최신인 계정 정보를 제공해야 합니다.</li>
          <li>
            계정과 로그인 수단을 안전하게 관리하고 무단 사용을 알게 되면 운영자에게
            알려야 합니다.
          </li>
          <li>
            다른 사람의 정보를 도용하거나 서비스의 인증·접근통제를 우회해서는 안
            됩니다.
          </li>
          <li>
            서비스 대상 연령과 만 14세 미만 가입 정책은{" "}
            <ConfirmationBadge /> 상태입니다.
          </li>
        </ul>
      </section>

      <section aria-labelledby="terms-user-duty">
        <h2 id="terms-user-duty">5. 이용자의 책임과 금지 행위</h2>
        <p>이용자는 관계 법령과 이 약관을 지켜 서비스를 이용해야 합니다.</p>
        <ul>
          <li>타인의 계정, 개인정보 또는 콘텐츠를 무단으로 이용하는 행위</li>
          <li>서비스나 API에 과도한 부하를 주거나 정상 동작을 방해하는 행위</li>
          <li>보안 취약점을 악용하거나 인증·사용자별 데이터 격리를 우회하는 행위</li>
          <li>불법적이거나 타인의 권리를 침해하는 내용을 저장하는 행위</li>
          <li>서비스를 역설계하여 비밀 정보나 다른 이용자의 정보를 취득하는 행위</li>
        </ul>
      </section>

      <section aria-labelledby="terms-operation">
        <h2 id="terms-operation">6. 서비스 운영, 변경과 중단</h2>
        <p>
          운영자는 보안, 안정성, 법령 준수 또는 기능 개선을 위해 서비스를
          변경하거나 일시 중단할 수 있습니다. 이용자에게 중요한 영향을 주는
          경우에는 가능한 범위에서 이유와 일정을 미리 알립니다. 긴급한 보안 사고,
          재해, 통신 장애처럼 사전 안내가 어려운 경우에는 복구 후 지체 없이
          알립니다.
        </p>
      </section>

      <section aria-labelledby="terms-content">
        <h2 id="terms-content">7. 이용자 데이터와 지식재산권</h2>
        <p>
          이용자가 입력한 프로젝트명, 할 일과 메모에 대한 권리는 이용자에게
          유지됩니다. 운영자는 서비스를 저장·동기화·표시하고 장애를 복구하는 데
          필요한 범위에서만 해당 데이터를 처리합니다. 몰입의 소프트웨어, 상표,
          디자인과 운영자가 만든 콘텐츠의 권리는 운영자 또는 정당한 권리자에게
          있습니다.
        </p>
      </section>

      <section aria-labelledby="terms-termination">
        <h2 id="terms-termination">8. 이용 종료와 계정 삭제</h2>
        <p>
          이용자는 서비스 이용을 중단하고 계정 삭제를 요청할 수 있어야 합니다.
          다만 현재 사용자용 계정 삭제 화면과 접수할 운영 문의처는 코드에서
          확인되지 않습니다. 공개 전 계정 삭제 방법, 본인 확인, 처리 기한,
          백업에서의 삭제 시점과 법정 보존 예외를 확정하여 안내해야 합니다.
        </p>
        <p>
          운영자가 위반을 이유로 이용을 제한하는 경우에는 객관적인 근거를 적용하고,
          원칙적으로 사유와 이의 제기 방법을 안내합니다. 긴급한 보안 위험이 있는
          경우에는 선제 조치 후 안내할 수 있습니다.
        </p>
      </section>

      <section aria-labelledby="terms-liability">
        <h2 id="terms-liability">9. 책임</h2>
        <p>
          운영자와 이용자는 자신의 귀책 사유로 상대방에게 발생한 손해에 대해 관계
          법령이 정한 범위에서 책임을 집니다. 운영자는 고의 또는 중대한 과실로 인한
          책임이나 법령상 배제할 수 없는 소비자 권리를 이 약관으로 제한하지
          않습니다.
        </p>
        <p>
          타이머와 기록은 네트워크, 브라우저의 백그라운드 정책 및 외부 인증·호스팅
          서비스의 상태에 영향을 받을 수 있습니다. 중요한 일정이나 법적 증빙을
          위해서는 이용자가 별도의 확인·백업 수단을 함께 사용하는 것이 좋습니다.
        </p>
      </section>

      <section aria-labelledby="terms-change">
        <h2 id="terms-change">10. 약관 변경</h2>
        <p>
          약관을 변경할 때에는 적용일과 변경 이유를 서비스에서 미리 알립니다.
          이용자에게 불리하거나 중요한 변경은 충분한 안내 기간과 관계 법령이
          요구하는 동의 절차를 적용합니다. 변경 전 체결된 계약에 어떤 약관이
          적용되는지와 이전 버전 열람 방법도 함께 안내합니다.
        </p>
      </section>

      <section aria-labelledby="terms-dispute">
        <h2 id="terms-dispute">11. 문의, 준거법과 분쟁 해결</h2>
        <p>
          서비스 문의를 실제로 접수할 이메일 또는 지원 채널은{" "}
          <ConfirmationBadge /> 상태입니다. 준거법과 관할은 운영 주체의 소재지와
          서비스 대상 시장을 확인한 뒤 관계 법령과 소비자의 법정 권리를 침해하지
          않는 범위에서 확정해야 합니다. 분쟁이 생기면 당사자는 우선 성실히
          협의하고, 해결되지 않으면 관계 법령에 따른 조정 또는 재판 절차를 이용할
          수 있습니다.
        </p>
      </section>

      <nav className="legal-next-document" aria-label="다른 법적 문서">
        <span>함께 확인해 주세요</span>
        <a href="/privacy">개인정보 처리방침 보기</a>
      </nav>
    </article>
  );
}

export default function LegalPage({ kind }: { kind: LegalPageKind }) {
  useEffect(() => {
    const previousTitle = document.title;
    const description = document.querySelector<HTMLMetaElement>(
      'meta[name="description"]',
    );
    const previousDescription = description?.content;

    document.title = pageMeta[kind].title;
    if (description) description.content = pageMeta[kind].description;

    return () => {
      document.title = previousTitle;
      if (description && previousDescription !== undefined) {
        description.content = previousDescription;
      }
    };
  }, [kind]);

  return (
    <div className="legal-site">
      <a className="legal-skip-link" href="#main-content">
        본문으로 건너뛰기
      </a>
      <LegalHeader active={kind} />
      <main className="legal-page" id="main-content" tabIndex={-1}>
        {kind === "privacy" ? <PrivacyPolicy /> : <TermsOfService />}
      </main>
      <LegalFooter />
    </div>
  );
}
