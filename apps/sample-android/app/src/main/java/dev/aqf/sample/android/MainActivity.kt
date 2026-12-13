package dev.aqf.sample.android

import android.app.Activity
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import dev.aqf.sample.cart.CartLine

/** REQ-001 UI: the rules live in :core (CartLine), this class only renders them. */
class MainActivity : Activity() {
    private val line = CartLine()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        val input = findViewById<EditText>(R.id.quantity_input)
        findViewById<Button>(R.id.apply).setOnClickListener {
            line.change(input.text.toString())
            render()
        }
        render()
    }

    private fun render() {
        findViewById<TextView>(R.id.quantity).text = "수량: ${line.quantity}"
        val error = findViewById<TextView>(R.id.error)
        error.text = line.error.orEmpty()
        error.visibility = if (line.error == null) View.GONE else View.VISIBLE
    }
}
