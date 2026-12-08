import { isSignupEnabled } from "#lib/server/auth/signup.js";

export function load(event) {
    return {
        user: event.locals.user,
        signupEnabled: isSignupEnabled(),
    };
}
