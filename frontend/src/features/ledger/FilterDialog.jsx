import { useId, useState } from "react"
import { ChevronDown } from "lucide-react"
import { categoryStatus, shortCardLabel, typeLabels } from "../../core/transaction-utils.js"
import { Button } from "../../ui/Button.jsx"
import { Modal } from "../../ui/Dialogs.jsx"
import { memberName } from "./MemberTotals.jsx"

const CONTROL_FIELD_CLASS =
  "h-10 w-full rounded-[var(--radius-control)] border border-border-strong bg-surface px-3 text-sm text-ink transition-[border-color] duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] focus:border-accent focus:outline-none"

const withoutDates = ({ day: _day, from: _from, to: _to, ...scope }) => scope

function FilterForm({ data, filters, group, options, currencies, viewerId, taxonomy, onApply }) {
  const { view, scope, amountMin, amountMax, sort, type, personOrCard, cardIds, currency } = filters
  const transactionFilters = view === "transactions"
  const [issue, setIssue] = useState("")
  const [selectedScope, setSelectedScope] = useState(cardIds ? "multiple" : personOrCard)
  const [selectedCategory, setSelectedCategory] = useState(
    scope.minor_id ? `${scope.major_id}:${scope.minor_id}` : scope.major_id,
  )

  const scopeId = useId()
  const currencyId = useId()
  const fromId = useId()
  const toId = useId()
  const categoryId = useId()
  const typeId = useId()
  const minId = useId()
  const maxId = useId()
  const sortId = useId()
  const reviewId = useId()

  const missingScope =
    selectedScope && selectedScope !== "multiple" && !options.some((option) => String(option.id) === selectedScope)
  const [categoryMajor, categoryMinor] = selectedCategory.split(":")
  const missingCategory =
    categoryMajor &&
    categoryMajor !== "unclassified" &&
    (!taxonomy.major[categoryMajor] || (categoryMinor && categoryMinor !== "unspecified" && !taxonomy.minor[categoryMinor]))

  function apply(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const selected = values.get("scope")
    const common = {
      personOrCard: selected === "multiple" ? "" : selected,
      cardIds: selected === "multiple" ? cardIds : "",
      currency: values.get("currency") ?? currency,
      offset: 0,
    }
    if (!transactionFilters) {
      onApply(common)
      return
    }
    const from = values.get("from")
    const to = values.get("to")
    const minimum = values.get("amountMin")
    const maximum = values.get("amountMax")
    if (Boolean(from) !== Boolean(to) || (from && from > to)) {
      setIssue("조회 시작일과 종료일을 올바른 순서로 선택해 주세요.")
      return
    }
    const validAmount = (value) => !value || /^-?[0-9]{1,14}(?:\.[0-9]{1,4})?$/.test(value)
    if (!validAmount(minimum) || !validAmount(maximum)) {
      setIssue("금액은 소수점 아래 네 자리까지 입력할 수 있어요.")
      return
    }
    if (minimum && maximum && Number(minimum) > Number(maximum)) {
      setIssue("최소 금액은 최대 금액 이하여야 해요.")
      return
    }
    const [major_id, minor_id = ""] = values.get("category").split(":")
    const period = scope.day && from === scope.day && to === scope.day ? { day: scope.day } : from ? { from, to } : {}
    const review = values.get("review")
    onApply({
      ...common,
      amountMin: minimum,
      amountMax: maximum,
      sort: values.get("sort"),
      type: values.get("type"),
      searchMonths: from ? 1 : filters.searchMonths,
      scope: {
        ...withoutDates(scope),
        ...period,
        major_id,
        minor_id,
        ...(!group && {
          review_only: review === "all-review",
          needs_review: review === "needs-review",
          category_state: categoryStatus[review] ? review : "",
        }),
      },
    })
  }

  return (
    <form onSubmit={apply} className="grid gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <label htmlFor={scopeId} className="text-[13px] font-medium text-ink-secondary">
            {group ? "결제한 멤버" : "카드"}
          </label>
          <select
            id={scopeId}
            name="scope"
            value={selectedScope}
            onChange={(event) => setSelectedScope(event.target.value)}
            className={CONTROL_FIELD_CLASS}
          >
            <option value="">{group ? "모든 멤버" : "모든 카드"}</option>
            {cardIds && <option value="multiple">선택한 카드 {cardIds.split(",").length}장</option>}
            {missingScope && <option value={selectedScope}>{group ? "선택한 멤버" : "선택한 카드"}</option>}
            {options.map((option) => (
              <option key={option.id} value={option.id}>
                {group
                  ? memberName(option, viewerId)
                  : `${shortCardLabel(option)}${option.registered ? "" : " (등록 해제)"}`}
              </option>
            ))}
          </select>
        </div>

        {(currencies.length > 1 || currency) && (
          <div className="grid gap-1.5">
            <label htmlFor={currencyId} className="text-[13px] font-medium text-ink-secondary">
              통화
            </label>
            <select id={currencyId} name="currency" defaultValue={currency} className={CONTROL_FIELD_CLASS}>
              <option value="">전체 통화</option>
              {currencies.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {transactionFilters && (
        <details
          open={Boolean(
            scope.day ||
              scope.from ||
              scope.major_id ||
              scope.review_only ||
              scope.needs_review ||
              scope.category_state ||
              amountMin ||
              amountMax ||
              sort ||
              type,
          )}
          className="group border-t border-border pt-3"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between py-1 text-[13px] font-semibold text-ink-secondary hover:text-ink">
            <span>기간·카테고리·금액·정렬</span>
            <ChevronDown
              size={15}
              strokeWidth={1.85}
              aria-hidden="true"
              className="transition-transform duration-[160ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-open:rotate-180"
            />
          </summary>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <label htmlFor={fromId} className="text-[13px] font-medium text-ink-secondary">
                시작일
              </label>
              <input
                id={fromId}
                type="date"
                name="from"
                defaultValue={scope.day || scope.from}
                max={data?.today}
                className={CONTROL_FIELD_CLASS}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor={toId} className="text-[13px] font-medium text-ink-secondary">
                종료일
              </label>
              <input
                id={toId}
                type="date"
                name="to"
                defaultValue={scope.day || scope.to}
                max={data?.today}
                className={CONTROL_FIELD_CLASS}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor={categoryId} className="text-[13px] font-medium text-ink-secondary">
                카테고리
              </label>
              <select
                id={categoryId}
                name="category"
                value={selectedCategory}
                onChange={(event) => setSelectedCategory(event.target.value)}
                className={CONTROL_FIELD_CLASS}
              >
                <option value="">모든 카테고리</option>
                <option value="unclassified">미분류</option>
                {missingCategory && <option value={selectedCategory}>선택한 카테고리</option>}
                {taxonomy.list.map((major) => (
                  <optgroup label={major.name} key={major.id}>
                    <option value={major.id}>{major.name} 전체</option>
                    <option value={`${major.id}:unspecified`}>소분류 미지정</option>
                    {major.children.map((minor) => (
                      <option key={minor.id} value={`${major.id}:${minor.id}`}>
                        {minor.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div className="grid gap-1.5">
              <label htmlFor={typeId} className="text-[13px] font-medium text-ink-secondary">
                거래 유형
              </label>
              <select id={typeId} name="type" defaultValue={type} className={CONTROL_FIELD_CLASS}>
                <option value="">모든 거래 유형</option>
                {Object.entries(typeLabels).map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid gap-1.5">
              <label htmlFor={minId} className="text-[13px] font-medium text-ink-secondary">
                최소 순결제액
              </label>
              <input
                id={minId}
                name="amountMin"
                type="number"
                inputMode="decimal"
                step="any"
                max="99999999999999"
                min="-99999999999999"
                defaultValue={amountMin}
                className={CONTROL_FIELD_CLASS}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor={maxId} className="text-[13px] font-medium text-ink-secondary">
                최대 순결제액
              </label>
              <input
                id={maxId}
                name="amountMax"
                type="number"
                inputMode="decimal"
                step="any"
                max="99999999999999"
                min="-99999999999999"
                defaultValue={amountMax}
                className={CONTROL_FIELD_CLASS}
              />
            </div>

            <div className="grid gap-1.5">
              <label htmlFor={sortId} className="text-[13px] font-medium text-ink-secondary">
                거래 정렬
              </label>
              <select id={sortId} name="sort" defaultValue={sort} className={CONTROL_FIELD_CLASS}>
                <option value="">최신순</option>
                <option value="oldest">오래된 순</option>
                <option value="amount_high">통화별 금액 높은 순</option>
                <option value="amount_low">통화별 금액 낮은 순</option>
              </select>
            </div>

            {!group && (
              <div className="grid gap-1.5">
                <label htmlFor={reviewId} className="text-[13px] font-medium text-ink-secondary">
                  분류 상태
                </label>
                <select
                  id={reviewId}
                  name="review"
                  defaultValue={
                    scope.review_only
                      ? "all-review"
                      : scope.needs_review
                        ? "needs-review"
                        : scope.category_state
                  }
                  className={CONTROL_FIELD_CLASS}
                >
                  <option value="">모든 분류 상태</option>
                  <option value="all-review">분류 검토 전체</option>
                  <option value="needs-review">검토 필요</option>
                  {Object.entries(categoryStatus).map(([state, label]) => (
                    <option key={state} value={state}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </details>
      )}

      {issue && (
        <p className="text-[13px] font-medium text-negative" role="alert">
          {issue}
        </p>
      )}

      <div className="flex justify-end border-t border-border pt-3">
        <Button type="submit" variant="primary">
          필터 적용
        </Button>
      </div>
    </form>
  )
}

/**
 * Modal dialog wrapping the ledger filter form with exact date/amount validation and focus restoration.
 */
export function FilterDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  data,
  filters,
  group,
  options,
  currencies,
  viewerId,
  taxonomy,
  onApply,
}) {
  return (
    <Modal open={open} onOpenChange={onOpenChange} onCloseAutoFocus={onCloseAutoFocus} title="조회 필터">
      {open && (
        <FilterForm
          data={data}
          filters={filters}
          group={group}
          options={options}
          currencies={currencies}
          viewerId={viewerId}
          taxonomy={taxonomy}
          onApply={onApply}
        />
      )}
    </Modal>
  )
}
