export default {
  scenarios: [{
    name: "expense history",
    ready: "h1",
    async seed(page) {
      const amounts = Array.from({ length: 127 }, (_, i) => i + 1)
      await page.getByLabel("Amounts").fill(amounts.join("\n"))
      await page.getByRole("button", { name: "Import" }).click()
      await page.getByText("127 transactions").waitFor()
    },
    collections: [{
      key: "expenses",
      path: "transactions",
      id: "id",
      required: ["categoryId"]
    }],
    async verify(page) {
      const rows = await page.getByRole("listitem").count()
      if (rows !== 127) throw new Error("Expected 127 visible transactions, found " + rows)
      await page.getByText("127 / uncategorized", { exact: true }).waitFor()
    }
  }]
}
