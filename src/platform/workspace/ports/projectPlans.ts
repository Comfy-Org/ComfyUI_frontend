interface ProjectPlansAccess {
  showPricingTable(): Promise<boolean>
}

export let useProjectPlans: () => ProjectPlansAccess = () => ({
  showPricingTable: async () => false,
})

export function provideProjectPlans(usePlans: () => ProjectPlansAccess): void {
  useProjectPlans = usePlans
}
