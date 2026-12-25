export const reaProjectLocations = [
  {
    id: "rea.project-dist",
    owner: "REA build",
    reason: "Compiled and packaged REA output may serve builds or installed development tools.",
    projectRelative: "dist",
    projectTree: true,
  },
  {
    id: "rea.project-site",
    owner: "REA website build",
    reason: "Generated website and translated pages can be used for a release or preview.",
    projectRelative: "website/_site",
    projectTree: true,
  },
  {
    id: "rea.project-docs-site",
    owner: "VitePress",
    reason: "Generated documentation may back a preview or deployment.",
    projectRelative: "docs/.vitepress/dist",
    projectTree: true,
  },
  {
    id: "rea.project-coverage",
    owner: "Vitest",
    reason: "Retained coverage reports may be read by CI and review tooling.",
    projectRelative: "coverage",
    projectTree: true,
  },
  {
    id: "rea.project-mutation",
    owner: "Stryker",
    reason: "Mutation reports can be required for diagnosis and reproducibility.",
    projectRelative: "reports/mutation",
    projectTree: true,
  },
] as const;
