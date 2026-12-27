import { create } from "zustand"
import { persist } from "zustand/middleware"

export const useExpenses = create(persist(set => ({
  transactions: [],
  add: amounts => set(state => ({
    transactions: state.transactions.concat(amounts.map(amount => ({
      id: crypto.randomUUID(), amount
    })))
  }))
}), {
  name: "expenses",
  version: 1
}))
