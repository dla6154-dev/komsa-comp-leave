const CompLeaveCenters = (() => {
  const mokpo = "목포센터";
  const jindo = "진도센터";
  const jindoStart = "2027-01-01";

  function today() {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
  }

  function dateInCenter(center, transfer, date) {
    if (center === jindo && date < jindoStart) return false;
    if (!transfer) return true;
    return center === (date < transfer.effective_on ? transfer.from_center : transfer.to_center);
  }

  function isCurrentEmployee(center, transfer, today) {
    return !transfer || dateInCenter(center, transfer, today);
  }

  async function rows(query) {
    const result = [];
    for (let start = 0; ; start += 500) {
      const { data, error } = await query().range(start, start + 499);
      if (error) throw error;
      result.push(...data);
      if (data.length < 500) return result;
    }
  }

  async function load(client, center, options = {}) {
    const transfers = new Map((await rows(() => client.from("comp_leave_center_transfers")
      .select("employee_id,from_center,to_center,effective_on").order("employee_id")))
      .filter(t => t.from_center === center || t.to_center === center)
      .map(t => [t.employee_id, t]));
    function employees() {
      let query = client.from("employees").select("id,name,employee_code,status,sort_order,organization");
      if (!options.admin) query = query.eq("status", "active");
      query = transfers.size
        ? query.or(`organization.eq.${center},id.in.(${[...transfers.keys()].join(",")})`)
        : query.eq("organization", center);
      if (options.admin) query = query.order("sort_order", { nullsFirst: false });
      return query.order("name").order("id");
    }
    const roster = await rows(employees);
    const ids = roster.map(employee => employee.id);
    const holidaysTable = center === jindo ? "jindo_comp_leave_holidays" : "comp_leave_holidays";
    const [holidays, earned, usage] = await Promise.all([
      rows(() => {
        let query = client.from(holidaysTable).select("id,holiday_date,holiday_name,note,is_active");
        if (!options.admin) query = query.eq("is_active", true);
        return query.order("holiday_date").order("id");
      }),
      ids.length ? rows(() => client.from("comp_leave_earned")
        .select("id,employee_id,holiday_date,holiday_name,earned_hours,office,shift_type,start_hour,end_hour,note,entry_source,is_overtime")
        .in("employee_id", ids).order("holiday_date", { ascending: Boolean(options.admin) }).order("id")) : [],
      ids.length ? rows(() => client.from("comp_leave_usage")
        .select("id,employee_id,used_date,used_hours,note,created_at")
        .in("employee_id", ids).order("used_date", { ascending: Boolean(options.admin) }).order("id")) : []
    ]);
    const carryover = new Map();
    if (center === jindo) {
      for (const [id, transfer] of transfers) {
        const earnedBefore = earned.filter(r => r.employee_id === id && r.holiday_date < transfer.effective_on && !r.is_overtime);
        const usedBefore = usage.filter(r => r.employee_id === id && r.used_date < transfer.effective_on);
        carryover.set(id, earnedBefore.reduce((sum, r) => sum + Number(r.earned_hours), 0)
          - usedBefore.reduce((sum, r) => sum + Number(r.used_hours), 0));
      }
    }
    return {
      employees: roster,
      holidays,
      earned: earned.filter(r => dateInCenter(center, transfers.get(r.employee_id), r.holiday_date)),
      usage: usage.filter(r => dateInCenter(center, transfers.get(r.employee_id), r.used_date)),
      transfers,
      carryover
    };
  }

  return { mokpo, jindo, jindoStart, today, dateInCenter, isCurrentEmployee, load };
})();
