begin;

alter table bank_cash_event add column period_start date check (isfinite(period_start));

alter table bank_cash_event drop constraint bank_cash_event_event_type_check;
alter table bank_cash_event add constraint bank_cash_event_event_type_check
  check (event_type in ('DRAWDOWN','ROLLOVER','RATE','REPAYMENT','INTEREST_PAYMENT','REVERSAL'));

alter table bank_cash_event drop constraint ck_bank_cash_event_shape;
alter table bank_cash_event add constraint ck_bank_cash_event_shape check (
  case event_type
    when 'DRAWDOWN'  then drawdown_id is null and amount is not null and tenor is not null and reverses_event_id is null
    when 'ROLLOVER'  then drawdown_id is not null and amount is null and tenor is null and reverses_event_id is null
    when 'RATE'      then drawdown_id is not null and benchmark_rate is not null and amount is null and tenor is null and reverses_event_id is null
    when 'REPAYMENT' then drawdown_id is not null and amount is not null and tenor is null and benchmark_rate is null and reverses_event_id is null
    when 'INTEREST_PAYMENT' then drawdown_id is not null and amount is not null and tenor is null and benchmark_rate is null and reverses_event_id is null
    else reverses_event_id is not null and drawdown_id is null and amount is null and tenor is null and benchmark_rate is null
  end
);

alter table bank_cash_event add constraint ck_bank_cash_event_interest_period check (
  case when event_type = 'INTEREST_PAYMENT'
    then period_start is not null and event_date > period_start
    else period_start is null
  end
);

commit;
