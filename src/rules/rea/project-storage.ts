export const reaProjectLocations = [
  {
    id: "rea.project-dist",
    owner: "REA build",
    reason: "Compiled and packaged REA output may serve builds or installed development tools.",
    projectRelative: "dist",
    projectTree: true,
  },
  {
    id: "rea.project-turbo-cache",
    owner: "Turbo",
    reason: "Turbo task archives may serve active builds and cache restore.",
    projectRelative: ".turbo/cache",
    projectTree: true,
  },
  {
    id: "rea.project-ci-build-cache",
    owner: "REA CI",
    reason: "Portable build cache archives are tied to the selected checkout's CI plan.",
    projectRelative: ".cache/ci-build-cache",
    projectTree: true,
  },
] as const;
