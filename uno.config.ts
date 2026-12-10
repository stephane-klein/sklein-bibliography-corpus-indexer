import extractorSvelte from "@unocss/extractor-svelte";
import { defineConfig, presetWind4 } from "unocss";

const pageCard = "bg-white border border-gray-200 rounded-sm my-6 p-6 sm:p-8";

export default defineConfig({
    presets: [presetWind4()],
    extractors: [extractorSvelte()],
    // The collection class contract lists utilities that must stay out of the
    // global stylesheet: they are generated into the collections stylesheet
    // only. Reading that list here would ship them to every page.
    content: {
        pipeline: {
            exclude: [/collection-body-classes\.js$/, /collections-body\.css$/],
        },
    },
    shortcuts: {
        page: "max-w-[1920px] mx-auto",
        "page-medium": `max-w-6xl mx-4 sm:mx-auto ${pageCard}`,
        "page-narrow": `max-w-4xl mx-4 sm:mx-auto ${pageCard}`,
    },
});
