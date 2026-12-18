package main

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/spf13/cobra"

	"github.com/paprikaoss/paprika/server/internal/keystore"
	"github.com/paprikaoss/paprika/server/internal/server"
	"github.com/paprikaoss/paprika/server/internal/sqlitedriver"
)

type keyFileOptions struct {
	DB  string
	Out string
}

func newKeyFileCmd(h handlers) *cobra.Command {
	var o keyFileOptions
	cmd := &cobra.Command{
		Use:   "key-file",
		Short: "Grava o arquivo de chave para o servidor subir destravado (serve --key-file)",
		Long: "Pede a senha (ou um código de recuperação) e grava em --out (0600, nunca sobrescreve) a chave que abre\n" +
			"o chaveiro <db>.keys. Com ela, paprika serve --key-file sobe com o banco, o time e os agentes\n" +
			"destravados; o navegador continua pedindo a senha. Quem tiver o arquivo abre os dados: ele troca a\n" +
			"proteção em repouso por reinícios sem ninguém. Só para instâncias já configuradas com banco cifrado.",
		Args: cobra.NoArgs,
		RunE: func(cmd *cobra.Command, args []string) error {
			if o.Out == "" {
				return usageError{message: "uso: paprika key-file --out ARQUIVO"}
			}
			return h.keyFile(o)
		},
	}
	addDBFlag(cmd, &o.DB)
	cmd.Flags().StringVar(&o.Out, "out", "", "Onde gravar o arquivo de chave (não pode existir)")
	return cmd
}

func instanceSetUp(dbPath string) error {
	if !keystore.Exists(dbPath + ".keys") {
		return fmt.Errorf("o chaveiro %s.keys não existe: o arquivo de chave só destrava uma instância já configurada; faça a primeira configuração no navegador", dbPath)
	}
	if _, err := os.Stat(dbPath); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("o banco %s não existe: o arquivo de chave só destrava uma instância já configurada", dbPath)
		}
		return err
	}
	enc, err := sqlitedriver.Encrypted(dbPath)
	if err != nil {
		return err
	}
	if !enc {
		return fmt.Errorf("o banco %s não é cifrado: o arquivo de chave só vale para bancos cifrados", dbPath)
	}
	return nil
}

func runKeyFile(o keyFileOptions, stdin io.Reader, stderr io.Writer) error {
	dbPath, _ := filepath.Abs(o.DB)
	if err := instanceSetUp(dbPath); err != nil {
		return err
	}
	sealed, err := keystore.Load(dbPath + ".keys")
	if err != nil {
		return err
	}
	ks, _, err := openSealed(sealed, stdin, stderr)
	if err != nil {
		return err
	}
	defer ks.Wipe()
	if ks.Key(server.DBKey) == nil {
		return errors.New("o chaveiro não tem a chave do banco: destrave o Paprika uma vez com a senha (paprika serve)")
	}
	if err := ks.WriteKeyFile(o.Out); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return fmt.Errorf("%s já existe: escolha outro caminho ou apague o arquivo antigo", o.Out)
		}
		return err
	}
	fmt.Fprintf(stderr, "arquivo de chave gravado em %s (0600). Quem tiver este arquivo abre o banco: não o coloque no backup nem na mesma pasta do banco.\n", o.Out)
	return nil
}

func serveVaultKey(o serveOptions, dbPath string) ([]byte, error) {
	if o.KeyFile == "" {
		return nil, nil
	}
	if err := instanceSetUp(dbPath); err != nil {
		return nil, err
	}
	key, err := keystore.ReadKeyFile(o.KeyFile)
	if err != nil {
		return nil, fmt.Errorf("arquivo de chave %s: %w", o.KeyFile, err)
	}
	return key, nil
}
