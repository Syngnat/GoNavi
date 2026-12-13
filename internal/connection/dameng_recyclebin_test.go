package connection

import "testing"

func TestIsDamengRecycleBinObjectName(t *testing.T) {
	tests := []struct {
		name  string
		input string
		want  bool
	}{
		{name: "plain BIN$ object", input: "BIN$6257$0", want: true},
		{name: "lowercase prefix", input: "bin$6257$0", want: true},
		{name: "quoted identifier", input: `"BIN$6257$0"`, want: true},
		{name: "padded form", input: "BIN$abc==$0", want: true},
		{name: "normal table", input: "APPLY_MAIN", want: false},
		{name: "table starting with BIN", input: "BINARY_DATA", want: false},
		{name: "empty", input: "", want: false},
		{name: "prefix only", input: "BIN$", want: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := IsDamengRecycleBinObjectName(test.input); got != test.want {
				t.Fatalf("IsDamengRecycleBinObjectName(%q) = %v, want %v", test.input, got, test.want)
			}
		})
	}
}

func TestIsDamengRecycleBinSchema(t *testing.T) {
	if !IsDamengRecycleBinSchema("__RECYCLE_USER__") {
		t.Fatal("expected the internal recycle schema to be recognised")
	}
	if !IsDamengRecycleBinSchema("__recycle_user__") {
		t.Fatal("schema comparison must be case-insensitive")
	}
	if IsDamengRecycleBinSchema("SYSDBA") {
		t.Fatal("a normal schema must not be treated as the recycle bin")
	}
}
