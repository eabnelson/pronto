//! Times as the server writes them (`2026-01-05T09:30:00.000Z`) and as the feed shows them.

/// Milliseconds since 1970 for a UTC ISO 8601 time, or `None` when it isn't one.
pub fn parse_iso_ms(iso: &str) -> Option<i64> {
    let b = iso.as_bytes();
    if b.len() < 19
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let n = |r: std::ops::Range<usize>| iso.get(r)?.parse::<i64>().ok();
    let (y, mo, d, h, mi, s) = (
        n(0..4)?,
        n(5..7)?,
        n(8..10)?,
        n(11..13)?,
        n(14..16)?,
        n(17..19)?,
    );
    let mut ms = 0;
    let mut rest = &iso[19..];
    if let Some(frac) = rest.strip_prefix('.') {
        let digits: String = frac.chars().take_while(char::is_ascii_digit).collect();
        rest = &frac[digits.len()..];
        ms = format!("{digits:0<3}")[..3].parse().ok()?;
    }
    let offset_min = match rest {
        "" | "Z" => 0,
        o if o.len() == 6 => {
            let sign = if o.starts_with('-') { -1 } else { 1 };
            sign * (o.get(1..3)?.parse::<i64>().ok()? * 60 + o.get(4..6)?.parse::<i64>().ok()?)
        }
        _ => return None,
    };
    Some(
        (days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + s - offset_min * 60) * 1000 + ms,
    )
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// "now", "5m", "3h", "2d", then "Jan 5" (with the year once it isn't this one).
pub fn relative_time(iso: &str, now_ms: i64) -> String {
    let Some(at) = parse_iso_ms(iso) else {
        return String::new();
    };
    let secs = (now_ms - at).max(0) / 1000;
    match secs {
        0..60 => "now".into(),
        60..3600 => format!("{}m", secs / 60),
        3600..86_400 => format!("{}h", secs / 3600),
        86_400..604_800 => format!("{}d", secs / 86_400),
        _ => {
            let (y, m, d) = civil(at.div_euclid(86_400_000));
            let (now_y, _, _) = civil(now_ms.div_euclid(86_400_000));
            let month = MONTHS[(m - 1) as usize];
            if y == now_y {
                format!("{month} {d}")
            } else {
                format!("{month} {d}, {y}")
            }
        }
    }
}

fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_server_times() {
        assert_eq!(parse_iso_ms("1970-01-01T00:00:00.000Z"), Some(0));
        assert_eq!(
            parse_iso_ms("2026-01-05T09:30:00.250Z"),
            Some(1_767_605_400_250)
        );
        assert_eq!(
            parse_iso_ms("2026-01-05T10:30:00+01:00"),
            Some(1_767_605_400_000)
        );
        assert_eq!(parse_iso_ms("yesterday"), None);
    }

    #[test]
    fn relative() {
        let now = parse_iso_ms("2026-03-10T12:00:00Z").unwrap();
        assert_eq!(relative_time("2026-03-10T11:59:30Z", now), "now");
        assert_eq!(relative_time("2026-03-10T11:15:00Z", now), "45m");
        assert_eq!(relative_time("2026-03-10T07:00:00Z", now), "5h");
        assert_eq!(relative_time("2026-03-08T12:00:00Z", now), "2d");
        assert_eq!(relative_time("2026-01-05T12:00:00Z", now), "Jan 5");
        assert_eq!(relative_time("2025-12-24T12:00:00Z", now), "Dec 24, 2025");
    }
}
