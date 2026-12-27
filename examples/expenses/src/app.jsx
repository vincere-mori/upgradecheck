import React, { useState } from "react"
import { createRoot } from "react-dom/client"
import { useExpenses } from "./store"

function Expenses() {
  const [amounts, setAmounts] = useState("")
  const { transactions, add } = useExpenses()
  return <main>
    <h1>Expenses</h1>
    <label>Amounts
      <textarea value={amounts} onChange={event => setAmounts(event.target.value)} />
    </label>
    <button onClick={() => {
      add(amounts.split("\n").filter(Boolean).map(Number))
      setAmounts("")
    }}>Import</button>
    <p>{transactions.length} transactions</p>
    <ol>{transactions.map(row => <li key={row.id}>{row.amount} / {row.categoryId ?? "none"}</li>)}</ol>
  </main>
}

createRoot(document.getElementById("root")).render(<Expenses />)
