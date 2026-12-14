// REQ-001 cart line. The rules live in src/quantity.ts (Vitest + Stryker); this screen only renders
// them and is covered by the Maestro flows in .maestro/ (testID → Maestro `id`).
import { useReducer, useState } from 'react'
import { Button, SafeAreaView, StyleSheet, Text, TextInput } from 'react-native'
import { CartLine } from './src/quantity'

export default function App() {
  const [line] = useState(() => new CartLine())
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const [input, setInput] = useState('')

  const apply = () => {
    line.change(input)
    rerender()
  }

  return (
    <SafeAreaView style={styles.screen}>
      <Text style={styles.title}>샘플 상품</Text>
      <Text testID="quantity">{`수량: ${line.quantity}`}</Text>
      <TextInput
        testID="quantity_input"
        accessibilityLabel="수량"
        placeholder="수량"
        value={input}
        onChangeText={setInput}
        style={styles.input}
      />
      <Button testID="apply" title="변경" onPress={apply} />
      {line.error !== null && (
        <Text testID="error" accessibilityRole="alert" style={styles.error}>
          {line.error}
        </Text>
      )}
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 24, gap: 12 },
  title: { fontSize: 20 },
  input: { borderWidth: 1, borderColor: '#888', padding: 8 },
  error: { color: '#b00020' },
})
