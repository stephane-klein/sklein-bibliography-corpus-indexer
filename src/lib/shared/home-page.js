// The root URL opens one of these pages for a signed-in user. The database
// repeats the list in users_home_page_check because SQL cannot import it.
export const HOME_PAGE_WELCOME = "welcome";
export const HOME_PAGE_COLLECTIONS = "collections";
export const HOME_PAGE_DOCUMENTS = "documents";
export const HOME_PAGE_DEFAULT = HOME_PAGE_WELCOME;
export const HOME_PAGES = [HOME_PAGE_WELCOME, HOME_PAGE_COLLECTIONS, HOME_PAGE_DOCUMENTS];

const HOME_PAGE_PATHS = {
    [HOME_PAGE_WELCOME]: "/welcome",
    [HOME_PAGE_COLLECTIONS]: "/collections",
    [HOME_PAGE_DOCUMENTS]: "/documents",
};

export function isHomePage(value) {
    return HOME_PAGES.includes(value);
}

export function homePagePath(value) {
    return HOME_PAGE_PATHS[value] ?? HOME_PAGE_PATHS[HOME_PAGE_DEFAULT];
}
