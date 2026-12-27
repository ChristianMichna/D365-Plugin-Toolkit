// Colors live in theme files only. Everything else uses semantic tokens (var(--…)).
export default {
    extends: ["stylelint-config-standard"],
    rules: {
        "color-no-hex": true,
        "color-named": "never",
        "function-disallowed-list": ["rgb", "rgba", "hsl", "hsla", "oklch", "lab", "lch", "hwb"],
        "selector-class-pattern": null,
        "custom-property-pattern": null,
        "no-descending-specificity": null,

        // What makes an interface look generated, as far as a machine can see it (.claude/skills/no-slop-ui).
        "declaration-property-value-disallowed-list": {
            "text-transform": ["uppercase"],
            "/^font-variant/": ["/caps/"],
            "letter-spacing": ["/^\\+?[0-9.]*[1-9]/"],
            "/^(backdrop-)?filter$/": ["/blur/"],
            "/^(-webkit-)?background-clip$/": ["text"],
            "/^transition/": ["/\\ball\\b/"],
        },
    },
    overrides: [
        {
            files: ["src/ui/theme/*.css"],
            rules: { "color-no-hex": null, "function-disallowed-list": null },
        },
    ],
};
