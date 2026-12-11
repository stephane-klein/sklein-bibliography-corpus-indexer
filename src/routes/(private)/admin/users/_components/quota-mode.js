// The editor starts on the choice that matches the stored quota.
export function invitationQuotaMode(quota) {
    if (quota === -1) return "unlimited";
    if (quota === 0) return "none";
    return "limited";
}
